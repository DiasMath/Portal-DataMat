/* eslint-disable @typescript-eslint/no-require-imports -- This CommonJS test harness loads an allowlisted local emulator path at runtime. */
// Local test harness only. The parent runner sets this path to a local firebase-tools install.
const path = require("node:path");
const toolsRoot = process.env.PIPELINE_TEST_FIREBASE_TOOLS_ROOT;
if (!toolsRoot || !path.isAbsolute(toolsRoot)
    || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Local Auth Emulator configuration required.");
}
const { AuthEmulator, SingleProjectMode } = require(path.join(toolsRoot, "firebase-tools", "lib", "emulator", "auth"));
const emulator = new AuthEmulator({
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  host: "127.0.0.1", port: 9099,
  singleProjectMode: SingleProjectMode.NO_WARNING,
});
emulator.start().then(() => {
  process.stdout.write("Auth Emulator ready on loopback.\n");
}).catch(() => {
  process.stderr.write("Auth Emulator failed to start.\n");
  process.exitCode = 1;
});
