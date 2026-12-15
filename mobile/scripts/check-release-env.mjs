// Runs on Expo's build servers before a release build (the eas-build-pre-install hook).
// A store build has no laptop to find the server through, so it must carry a real https address.
const url = process.env.EXPO_PUBLIC_API_URL ?? "";
if (!/^https:\/\/[^/]+/.test(url) || url.includes("REPLACE")) {
  console.error(`EXPO_PUBLIC_API_URL is "${url}". Set it in mobile/eas.json to the hosted server's https address before building.`);
  process.exit(1);
}
console.log(`Release build will talk to ${url}`);
