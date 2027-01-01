# The app's calls as the iPhone's own (ADR 0355): a local Expo module, linked by `expo prebuild` from apps/mobile/modules.
# A build without them (plugins/with-system-calls.js) has nothing of CallKit in it.
require 'json'

properties = JSON.parse(File.read("#{Pod::Config.instance.installation_root}/Podfile.properties.json")) rescue {}
on = properties['agentes.systemCalls'] == 'true'

Pod::Spec.new do |s|
  s.name           = 'SystemCalls'
  s.version        = '1.0.0'
  s.summary        = "The app's calls as the phone's own: they ring, are answered and stay in its list as phone calls."
  s.description    = s.summary
  s.license        = 'AGPL-3.0-only'
  s.author         = 'agentes.chat'
  s.homepage       = 'https://agentes.chat'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/agentes-chat/agentes-chat.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = on ? '*.swift' : 'SystemCallsModule.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'OTHER_SWIFT_FLAGS' => on ? '$(inherited) -DSYSTEM_CALLS' : '$(inherited)'
  }

  if on
    s.resources = 'CallMark.png'
    s.frameworks = 'CallKit', 'Intents', 'PushKit'
    # Expo's own pod starts the app's code with no window.
    s.dependency 'Expo'
    install_modules_dependencies(s)
  end
end
