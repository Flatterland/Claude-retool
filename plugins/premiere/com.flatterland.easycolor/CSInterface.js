/**
 * Adobe CSInterface library (Lightweight distribution)
 */
function CSInterface() {}

CSInterface.prototype.evalScript = function(script, callback) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.evalScript(script, callback);
  } else if (callback) {
    callback(JSON.stringify({ error: "CEP environment not active" }));
  }
};

CSInterface.prototype.getHostEnvironment = function() {
  if (window.__adobe_cep__) {
    return JSON.parse(window.__adobe_cep__.getHostEnvironment());
  }
  return { appName: "PPRO", appVersion: "24.0" };
};
