# Aggiunge al progetto Xcode le integrazioni native di Vicina Social (SocialNative.swift: Liquid Glass di iOS 26)
# e fa usare a Capacitor il nostro ViewController, che registra il plugin.
# Lanciato dal workflow su macOS dopo «cap add ios» (la gemma «xcodeproj» arriva con CocoaPods).
require 'xcodeproj'
require 'fileutils'

FileUtils.cp('scripts/ios/SocialNative.swift', 'ios/App/App/SocialNative.swift')
proj = Xcodeproj::Project.open('ios/App/App.xcodeproj')
target = proj.targets.find { |t| t.name == 'App' } or abort('target App non trovato')
group = proj.main_group.find_subpath('App', false) or abort('gruppo App non trovato')
unless group.files.any? { |f| f.path == 'SocialNative.swift' }
  ref = group.new_reference('SocialNative.swift')
  target.add_file_references([ref])
end
proj.save

sb = 'ios/App/App/Base.lproj/Main.storyboard'
s = File.read(sb)
unless s.include?('SocialViewController')
  s2 = s.sub(/customClass="CAPBridgeViewController"\s+customModule="Capacitor"/, 'customClass="SocialViewController" customModule="App" customModuleProvider="target"')
  abort('storyboard: CAPBridgeViewController non trovato') if s2 == s
  File.write(sb, s2)
end
puts 'SocialNative aggiunto al progetto Xcode'
