const test = require("node:test");
const assert = require("node:assert/strict");
const { romanize } = require("./roman.cjs");
const { plan } = require("./registry.cjs");

test("Hindi script is spelled out the way Urdu is typed in Pakistan", () => {
  assert.equal(romanize("वक़्त क्या हुआ है?"), "waqt kya hua hai?");
  assert.equal(romanize("लाहौर का मौसम कैसा है"), "lahore ka mausam kaisa hai");
  assert.equal(romanize("कितने बजे हैं"), "kitne baje hain");
  assert.equal(romanize("अम्मी को कॉल करो"), "ammi ko call karo");
  assert.equal(romanize("करना समझ बात ठीक ज़रूर"), "karna samajh baat theek zaroor");
  assert.equal(romanize("Hey Nova, टाइम क्या है।"), "Hey Nova, time kya hai.");
});

test("Roman Urdu commands run like English ones", () => {
  const now = new Date("2027-01-01T10:05:00");
  assert.equal(plan(romanize("वक़्त क्या हुआ है?"), now).say, "It is 10:05 AM.");
  assert.equal(plan("kitne baj gaye", now).say, "It is 10:05 AM.");
  assert.match(plan("aaj kaun sa din hai", now).say, /^Today is Friday/);
  assert.equal(plan(romanize("यूट्यूब खोलो"), now).type, "open-url");
  assert.equal(plan("notepad kholo", now).label, "Notepad");
});
