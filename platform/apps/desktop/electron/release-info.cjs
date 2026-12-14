function releaseInfo(version) {
  return {
    version: version || "0.1.0",
    updates: "manual",
    detail: "Install a newer build by running the new Windows installer on this computer. This app does not download updates.",
  };
}

module.exports = { releaseInfo };
