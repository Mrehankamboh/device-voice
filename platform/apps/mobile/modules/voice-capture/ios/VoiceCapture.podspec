require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'VoiceCapture'
  s.version        = package['version']
  s.summary        = 'On-device microphone capture for Voice'
  s.license        = 'MIT'
  s.author         = 'Voice'
  s.homepage       = 'https://localhost'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'VoiceCaptureModule.swift'
end
