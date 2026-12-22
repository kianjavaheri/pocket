Pod::Spec.new do |s|
  s.name           = 'PocketUploads'
  s.version        = '1.0.0'
  s.summary        = 'Background uploads for Pocket'
  s.description    = 'Uploads that carry on while the iPhone is locked or Pocket is not open.'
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
