/** Home Screen / Lock Screen widget plus a Control Center "Play latest" button. */
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'PocketWidget',
  displayName: 'Pocket',
  colors: {
    $widgetBackground: '#0A0A0B',
    $accent: '#F2EFE6',
  },
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
