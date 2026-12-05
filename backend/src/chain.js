// Solana side. Uses the IDL generated from the program (idl/hyperpump.json).
import fs from 'node:fs';
import anchor from '@coral-xyz/anchor';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY } from '@solana/web3.js';
import { crashOffset, parseSlotHashes } from './core.js';
const { AnchorProvider, Program, Wallet, BN, utils } = anchor;
const u64le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

export function loadKeypair(file) { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8')))); }

export class Chain {
  constructor({ rpcUrl, keypair, idl }) {
    this.connection = new Connection(rpcUrl, 'confirmed');
    this.keypair = keypair;
    this.program = new Program(idl, new AnchorProvider(this.connection, new Wallet(keypair), { commitment: 'confirmed' }));
    const id = this.program.programId;
    this.configPda = PublicKey.findProgramAddressSync([Buffer.from('config_v2')], id)[0];
    this.vaultPda = PublicKey.findProgramAddressSync([Buffer.from('vault')], id)[0];
    this.roundPda = rid => PublicKey.findProgramAddressSync([Buffer.from('round_v2'), u64le(rid)], id)[0];
  }
  slot() { return this.connection.getSlot('confirmed'); }
  async nextRoundId() { return Number((await this.program.account.config.fetch(this.configPda)).nextRoundId); }
  async round(id) {
    const r = await this.program.account.round.fetchNullable(this.roundPda(id));
    return r && { id, startSlot: Number(r.startSlot), revealDeadline: Number(r.revealDeadline), openSlot: Number(r.openSlot), status: r.status,
      edgeBps: r.edgeBps, maxWinX100: r.maxWinX100, crashOffset: Number(r.crashOffset) };
  }
  openRound(id) {
    return this.program.methods.openRound(new BN(id))
      .accounts({ config: this.configPda, round: this.roundPda(id), authority: this.keypair.publicKey, systemProgram: SystemProgram.programId }).rpc();
  }
  /** Anyone may call this. It needs more compute than the default because the program scans the slot hashes. */
  reveal(id) {
    return this.program.methods.reveal()
      .accounts({ round: this.roundPda(id), slotHashes: SYSVAR_SLOT_HASHES_PUBKEY, caller: this.keypair.publicKey })
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 })]).rpc();
  }
  /** Crash slot offset of a round, computed from the chain's own slot hashes exactly as the program does. null = not decided yet. */
  async crashOffset(r) {
    const { context, value } = await this.connection.getAccountInfoAndContext(SYSVAR_SLOT_HASHES_PUBKEY, 'confirmed');
    return crashOffset({ startSlot: r.startSlot, roundId: r.id, edgeBps: r.edgeBps, now: context.slot, entries: parseSlotHashes(value.data, r.startSlot) });
  }
  async bets(id) {
    const filter = { memcmp: { offset: 8, bytes: utils.bytes.bs58.encode(u64le(id)) } }; // Bet.round_id follows the 8-byte discriminator
    return (await this.program.account.bet.all([filter])).map(b => ({ address: b.publicKey, player: b.account.player, roundId: id }));
  }
  betPda(rid, player) { return PublicKey.findProgramAddressSync([Buffer.from('bet_v2'), this.roundPda(rid).toBuffer(), player.toBuffer()], this.program.programId)[0]; }
  initialize({ minBet, maxBet, maxWinX100, edgeBps, windowSlots, revealSlots }) {
    return this.program.methods.initialize({ minBet: new BN(minBet), maxBet: new BN(maxBet), maxWinX100, edgeBps }, new BN(windowSlots), new BN(revealSlots))
      .accounts({ config: this.configPda, vault: this.vaultPda, authority: this.keypair.publicKey, systemProgram: SystemProgram.programId }).rpc();
  }
  updateSettings({ minBet, maxBet, maxWinX100, edgeBps }) {
    return this.program.methods.updateSettings({ minBet: new BN(minBet), maxBet: new BN(maxBet), maxWinX100, edgeBps })
      .accounts({ config: this.configPda, authority: this.keypair.publicKey }).rpc();
  }
  fundVault(lamports) {
    return this.program.methods.fundVault(new BN(lamports))
      .accounts({ config: this.configPda, vault: this.vaultPda, authority: this.keypair.publicKey, systemProgram: SystemProgram.programId }).rpc();
  }
  async config() { return this.program.account.config.fetchNullable(this.configPda); }
  placeBet(rid, lamports, targetX100 = 0) {
    const player = this.keypair.publicKey;
    return this.program.methods.placeBet(new BN(lamports), targetX100)
      .accounts({ config: this.configPda, round: this.roundPda(rid), bet: this.betPda(rid, player), vault: this.vaultPda, player, systemProgram: SystemProgram.programId }).rpc();
  }
  cashOut(rid) {
    const player = this.keypair.publicKey;
    return this.program.methods.cashOut().accounts({ round: this.roundPda(rid), bet: this.betPda(rid, player), player }).rpc();
  }
  #settleAccounts(b) {
    return { config: this.configPda, round: this.roundPda(b.roundId), bet: b.address, vault: this.vaultPda, player: b.player, systemProgram: SystemProgram.programId };
  }
  settle(b) { return this.program.methods.settleBet().accounts(this.#settleAccounts(b)).rpc(); }
  refund(b) { return this.program.methods.refundBet().accounts(this.#settleAccounts(b)).rpc(); }
}
