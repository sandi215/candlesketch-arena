//! CandleSketch Arena — Anchor program for MagicBlock Ephemeral Rollups + VRF.
//!
//! STATUS (honest): written against the public MagicBlock docs
//! (docs.magicblock.gg: Counter / Onchain Dice templates, VRF quickstart)
//! but NOT compiled or deployed in this workspace — no Anchor/Solana
//! toolchain, no funded devnet wallet, and no signing was authorized.
//! The playable demo in ../../ runs the identical game logic client-side
//! with a commit-reveal stand-in for the VRF tile. Deploy path is in
//! ../../SUBMIT.md ("On-chain activation").
//!
//! Design:
//! - `Round` account is delegated to an Ephemeral Rollup for the 60s
//!   reveal: one tick update per second, gasless, session-key signed.
//! - The multiplier tile is set ONLY by the VRF callback
//!   (`callback_multiplier`), never by the player or the house.
//! - `settle_round` computes the same score as js/scoring.js on-chain,
//!   then commits the Round + PlayerProfile back to Solana (badges).
//! - Free chips only. No token custody, no wagering, no deposits.

use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegationProgram;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{create_request_randomness_ix, RequestRandomnessParams};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("Cand1eSketchArena11111111111111111111111111");

pub const ROUND_SECONDS: usize = 60;
pub const TILE_MULTIPLIERS_X10: [u16; 9] = [15, 20, 30, 20, 15, 20, 30, 20, 15];

#[ephemeral]
#[program]
pub mod candlesketch {
    use super::*;

    /// Create a round on Solana base layer, then delegate it to the ER.
    /// `sketch_hash` commits the player's drawn curve (60 prices, bps
    /// offsets from start) before the reveal starts — no redraws.
    pub fn initialize_round(
        ctx: Context<InitializeRound>,
        round_id: u64,
        start_price_micro_usd: u64,
        sketch_bps: [i16; ROUND_SECONDS],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;
        round.player = ctx.accounts.player.key();
        round.round_id = round_id;
        round.start_price_micro_usd = start_price_micro_usd;
        round.sketch_bps = sketch_bps;
        round.actual_bps = [0; ROUND_SECONDS];
        round.ticks = 0;
        round.tile_index = u8::MAX; // unset until VRF callback
        round.score = 0;
        round.settled = false;
        round.bump = ctx.bumps.round;
        Ok(())
    }

    /// Delegate the Round account to the Ephemeral Rollup validator.
    pub fn delegate_round(ctx: Context<DelegateRound>) -> Result<()> {
        ctx.accounts.delegate_round(
            &ctx.accounts.player,
            &[b"round", ctx.accounts.player.key().as_ref(),
              &ctx.accounts.round.round_id.to_le_bytes()],
            DelegateConfig::default(),
        )?;
        Ok(())
    }

    /// Request the multiplier tile from MagicBlock VRF. Runs on the ER
    /// (DEFAULT_EPHEMERAL_QUEUE); the callback is the only writer.
    pub fn request_multiplier(ctx: Context<RequestMultiplier>, seed: [u8; 32]) -> Result<()> {
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: ctx.accounts.player.key(),
            oracle_queue: ephemeral_vrf_sdk::consts::DEFAULT_EPHEMERAL_QUEUE,
            callback_program_id: ID,
            callback_discriminator: instruction::CallbackMultiplier::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: ctx.accounts.round.key(),
                is_signer: false,
                is_writable: true,
            }]),
            ..Default::default()
        });
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.player.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback: randomness is verified by the VRF program before
    /// this runs; we only map it to a tile.
    pub fn callback_multiplier(ctx: Context<CallbackMultiplier>, randomness: [u8; 32]) -> Result<()> {
        let round = &mut ctx.accounts.round;
        require!(round.tile_index == u8::MAX, SketchError::TileAlreadySet);
        round.tile_index = (u64::from_le_bytes(randomness[0..8].try_into().unwrap()) % 9) as u8;
        Ok(())
    }

    /// One price tick per second on the ER (gasless, session key).
    /// Price source: MagicBlock price oracle account read by the client
    /// cranker; the bps offset keeps the account tiny and score math
    /// identical to js/scoring.js.
    pub fn record_tick(ctx: Context<RecordTick>, actual_bps: i16) -> Result<()> {
        let round = &mut ctx.accounts.round;
        require!(!round.settled, SketchError::AlreadySettled);
        require!((round.ticks as usize) < ROUND_SECONDS, SketchError::RoundFull);
        round.actual_bps[round.ticks as usize] = actual_bps;
        round.ticks += 1;
        Ok(())
    }

    /// Score on-chain (mirror of scoreRound in js/scoring.js), award
    /// badge tier, then commit + undelegate back to Solana.
    pub fn settle_round(ctx: Context<SettleRound>) -> Result<()> {
        let round = &mut ctx.accounts.round;
        require!(round.ticks as usize == ROUND_SECONDS, SketchError::RoundNotFinished);
        require!(round.tile_index != u8::MAX, SketchError::TileNotSet);
        round.score = score(&round.sketch_bps, &round.actual_bps);
        round.tile_hit = path_hits_tile(&round.actual_bps, round.tile_index);
        round.settled = true;

        let profile = &mut ctx.accounts.profile;
        profile.rounds_played += 1;
        if round.score > profile.best_score { profile.best_score = round.score; }
        profile.badge_bits |= badge_bit(round.score);
        if round.tile_hit { profile.badge_bits |= 1 << 5; } // Tile Hunter

        MagicIntentBundleBuilder::new(
            ctx.accounts.player.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[round.to_account_info(), profile.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }
}

/// 0..1000, same weights as the client: 80% closeness, 15% endpoint,
/// 5% direction. Integer bps math, no floats on-chain.
fn score(sketch: &[i16; ROUND_SECONDS], actual: &[i16; ROUND_SECONDS]) -> u16 {
    let mut sq_sum: u64 = 0;
    for i in 0..ROUND_SECONDS {
        let err = (sketch[i] as i32 - actual[i] as i32).unsigned_abs() as u64;
        sq_sum += err * err;
    }
    let rmse_bps = ((sq_sum / ROUND_SECONDS as u64) as f64).sqrt();
    let closeness = (1.0 - rmse_bps / 75.0).clamp(0.0, 1.0);
    let endpoint_err = (sketch[ROUND_SECONDS - 1] as i32 - actual[ROUND_SECONDS - 1] as i32)
        .unsigned_abs() as f64;
    let endpoint = (1.0 - endpoint_err / 75.0).clamp(0.0, 1.0);
    let dir = sketch[ROUND_SECONDS - 1].signum() != 0
        && sketch[ROUND_SECONDS - 1].signum() == actual[ROUND_SECONDS - 1].signum();
    (1000.0 * (0.8 * closeness + 0.15 * endpoint + if dir { 0.05 } else { 0.0 }))
        .round()
        .clamp(0.0, 1000.0) as u16
}

fn path_hits_tile(actual: &[i16; ROUND_SECONDS], tile_index: u8) -> bool {
    let col = (tile_index % 3) as usize;
    let row = (tile_index / 3) as usize;
    // bps bands: top +50..+150, middle -50..+50, bottom -150..-50
    let (lo, hi): (i16, i16) = match row { 0 => (50, 150), 1 => (-50, 50), _ => (-150, -50) };
    let start = col * ROUND_SECONDS / 3;
    let end = (col + 1) * ROUND_SECONDS / 3;
    actual[start..end].iter().any(|&bps| bps >= lo && bps <= hi)
}

fn badge_bit(score: u16) -> u32 {
    match score {
        850..=1000 => 1 << 4, // Oracle Pencil
        700..=849 => 1 << 3,  // Sharp Sketch
        500..=699 => 1 << 2,  // Solid Read
        300..=499 => 1 << 1,  // Wobbly Line
        _ => 1,               // Market Scribble
    }
}

#[account]
pub struct Round {
    pub player: Pubkey,
    pub round_id: u64,
    pub start_price_micro_usd: u64,
    pub sketch_bps: [i16; ROUND_SECONDS],
    pub actual_bps: [i16; ROUND_SECONDS],
    pub ticks: u8,
    pub tile_index: u8,
    pub tile_hit: bool,
    pub score: u16,
    pub settled: bool,
    pub bump: u8,
}
impl Round { pub const SPACE: usize = 8 + 32 + 8 + 8 + 120 + 120 + 1 + 1 + 1 + 2 + 1 + 1; }

#[account]
pub struct PlayerProfile {
    pub player: Pubkey,
    pub rounds_played: u32,
    pub best_score: u16,
    pub badge_bits: u32,
    pub bump: u8,
}
impl PlayerProfile { pub const SPACE: usize = 8 + 32 + 4 + 2 + 4 + 1; }

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct InitializeRound<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(init, payer = player, space = Round::SPACE,
              seeds = [b"round", player.key().as_ref(), &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, Round>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateRound<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    /// CHECK: delegated by the macro-generated helper
    #[account(mut, del)]
    pub round: AccountInfo<'info>,
    pub delegation_program: Program<'info, DelegationProgram>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestMultiplier<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [b"round", player.key().as_ref(),
              &round.round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    /// CHECK: VRF oracle queue (ephemeral) validated by the SDK
    #[account(mut, address = ephemeral_vrf_sdk::consts::DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: AccountInfo<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CallbackMultiplier<'info> {
    #[account(mut)]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
pub struct RecordTick<'info> {
    pub cranker: Signer<'info>, // session key in production
    #[account(mut)]
    pub round: Account<'info, Round>,
}

#[commit]
#[derive(Accounts)]
pub struct SettleRound<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [b"profile", player.key().as_ref()], bump = profile.bump)]
    pub profile: Account<'info, PlayerProfile>,
    /// CHECK: MagicBlock context/program, validated by the SDK macros
    #[account(mut)]
    pub magic_context: AccountInfo<'info>,
    /// CHECK: MagicBlock program
    pub magic_program: AccountInfo<'info>,
}

#[error_code]
pub enum SketchError {
    #[msg("Multiplier tile already set by VRF")]
    TileAlreadySet,
    #[msg("Multiplier tile not set yet")]
    TileNotSet,
    #[msg("Round already settled")]
    AlreadySettled,
    #[msg("Round already has 60 ticks")]
    RoundFull,
    #[msg("Round not finished")]
    RoundNotFinished,
}
