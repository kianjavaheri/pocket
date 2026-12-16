Pod::Spec.new do |s|
  s.name           = 'PocketAnalysis'
  s.version        = '1.0.0'
  s.summary        = 'On-device waveform + duration for audio files'
  s.description    = 'Decodes audio with AVAudioFile and returns waveform peaks for Pocket.'
  s.license        = 'MIT'
  s.author         = 'Pocket'
  s.homepage       = 'https://pocket.kianjavaheri911.workers.dev'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  s.static_framework = true
  s.source_files = "**/*.{h,m,swift}"
end
