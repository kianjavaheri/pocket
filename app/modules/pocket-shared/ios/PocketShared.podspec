Pod::Spec.new do |s|
  s.name           = 'PocketShared'
  s.version        = '1.0.0'
  s.summary        = 'App Group bridge for the Pocket extensions'
  s.description    = 'Shares the session and widget data with the share extension, widget and Siri shortcut.'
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
