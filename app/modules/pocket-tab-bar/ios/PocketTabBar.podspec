Pod::Spec.new do |s|
  s.name           = 'PocketTabBar'
  s.version        = '1.0.0'
  s.summary        = 'Native UIKit Liquid Glass full-width tab bar for Pocket'
  s.description    = 'Renders a full-width Liquid Glass tab bar with Apple interactive lens via UISegmentedControl + UIGlassContainerEffect.'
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
