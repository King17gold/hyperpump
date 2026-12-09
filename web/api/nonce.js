const crypto = require('crypto');

module.exports = async (req, res) => {
  const address = req.query.address;
  if (!address || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return res.status(400).json({ error: 'bad request' });
  }
  const message = `Sign in to Hyperpump\nHost: ${req.headers.host}\nWallet: ${address}\nNonce: ${crypto.randomBytes(16).toString('hex')}\nThis does not send a transaction.`;
  res.json({ message });
};
