/** "Share → Pocket" for audio files (Files, Voice Memos, Mail, other apps). Uploads directly. */
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'share',
  name: 'PocketShare',
  displayName: 'Pocket',
  frameworks: ['AVFoundation', 'Accelerate', 'UniformTypeIdentifiers'],
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
