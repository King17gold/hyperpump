const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

module.exports = async (req, res) => {
  const address = req.query.address;
  if (!address || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return res.status(400).json({ error: 'bad address' });
  }
  try {
    const r = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address] })
    });
    const data = await r.json();
    const v = data.result?.value;
    if (Number.isFinite(v)) return res.json({ lamports: v });
    res.status(502).json({ error: 'rpc failed' });
  } catch {
    res.status(502).json({ error: 'rpc failed' });
  }
};
