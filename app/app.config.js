// Extends app.json. `PUENTE_API_URL` (set by ../app.command to this Mac's LAN IP) becomes the
// default "Servidor" in the app, so a phone on the same Wi-Fi reaches the API with no setup.
module.exports = ({ config }) => ({
  ...config,
  extra: { ...config.extra, apiUrl: process.env.PUENTE_API_URL || config.extra?.apiUrl },
});
