const { withInfoPlist, withXcodeProject, withDangerousMod } = require("@expo/config-plugins");
const { addBuildSourceFileToGroup } = require("@expo/config-plugins/build/ios/utils/Xcodeproj");
const fs = require("fs");
const path = require("path");

function withVoiceCapture(config) {
  config = withInfoPlist(config, (item) => {
    item.modResults.NSMicrophoneUsageDescription = "Voice uses the microphone only while the app is open, so you can talk to the assistant.";
    return item;
  });
  config = withDangerousMod(config, ["ios", (item) => {
    const projectName = item.modRequest.projectName;
    const destination = path.join(item.modRequest.platformProjectRoot, projectName, "AskVoiceIntent.swift");
    const source = path.join(__dirname, "..", "modules", "voice-capture", "ios", "AskVoiceIntent.swift");
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    return item;
  }]);
  config = withXcodeProject(config, (item) => {
    const projectName = item.modRequest.projectName;
    addBuildSourceFileToGroup({
      filepath: `${projectName}/AskVoiceIntent.swift`,
      groupName: projectName,
      project: item.modResults,
    });
    return item;
  });
  return config;
}

module.exports = withVoiceCapture;
