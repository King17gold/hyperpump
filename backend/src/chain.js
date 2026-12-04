// Solana side. Uses the IDL generated from the program (idl/hyperpump.json).
import fs from 'node:fs';
import anchor from '@coral-xyz/anchor';
import { Connection, Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
const { AnchorProvider, Program, Wallet, BN, utils } = anchor;
const u64le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

export function loadKeypair(file) { return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8')))); }

export class Chain {
  constructor({ rpcUrl, keypair, idl }) {
    this.connection = new Connection(rpcUrl, 'confirmed');
    this.keypair = keypair;
    this.program = new Program(idl, new AnchorProvider(this.connection, new Wallet(keypair), { commitment: 'confirmed' }));
    const id = this.program.programId;
    this.configPda = PublicKey.findProgramAddressSync([Buffer.from('config')], id)[0];
    this.vaultPda = PublicKey.findProgramAddressSync([Buffer.from('vault')], id)[0];
    this.roundPda = rid => PublicKey.findProgramAddressSync([Buffer.from('round'), u64le(rid)], id)[0];
  }
  slot() { return this.connection.getSlot('confirmed'); }
  async nextRoundId() { return Number((await this.program.account.config.fetch(this.configPda)).nextRoundId); }
  async round(id) {
    const r = await this.program.account.round.fetchNullable(this.roundPda(id));
    return r && { startSlot: Number(r.startSlot), revealDeadline: Number(r.revealDeadline), openSlot: Number(r.openSlot), status: r.status };
  }
  openRound(id, commit) {
    return this.program.methods.openRound(new BN(id), [...commit])
      .accounts({ config: this.configPda, round: this.roundPda(id), authority: this.keypair.publicKey, systemProgram: SystemProgram.programId }).rpc();
  }
  reveal(id, seed) {
    return this.program.methods.reveal([...seed]).accounts({ round: this.roundPda(id), caller: this.keypair.publicKey }).rpc();
  }
  async bets(id) {
    const filter = { memcmp: { offset: 8, bytes: utils.bytes.bs58.encode(u64le(id)) } }; // Bet.round_id follows the 8-byte discriminator
    return (await this.program.account.bet.all([filter])).map(b => ({ address: b.publicKey, player: b.account.player, roundId: id }));
  }
  betPda(rid, player) { return PublicKey.findProgramAddressSync([Buffer.from('bet'), this.roundPda(rid).toBuffer(), player.toBuffer()], this.program.programId)[0]; }
  initialize({ maxBet, maxWinX100, windowSlots, revealSlots }) {
    return this.program.methods.initialize(new BN(maxBet), maxWinX100, new BN(windowSlots), new BN(revealSlots))
      .accounts({ config: this.configPda, vault: this.vaultPda, authority: this.keypair.publicKey, systemProgram: SystemProgram.programId }).rpc();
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
