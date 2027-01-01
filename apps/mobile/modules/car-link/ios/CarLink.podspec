# What the phone's app and its CarPlay side (ADR 0356, apps/mobile/carplay) need of each other: a local Expo module,
# linked by `expo prebuild` from apps/mobile/modules.
Pod::Spec.new do |s|
  s.name           = 'CarLink'
  s.version        = '1.0.0'
  s.summary        = 'Leaves the signed-in session where the car finds it, and keeps the phone right while a car shows the app.'
  s.description    = s.summary
  s.license        = 'AGPL-3.0-only'
  s.author         = 'agentes.chat'
  s.homepage       = 'https://agentes.chat'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/agentes-chat/agentes-chat.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
