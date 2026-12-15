# Releasing the Android app to Google Play

The mobile app is an Expo (React Native) project in `mobile/`. Expo builds the Android App Bundle
(`.aab`) on its own servers, so no Android phone and no local Android build is needed. The bundle is
uploaded to Play Console in a browser.

App ID: `com.wildcatterventures.advisly`. Google treats this as permanent once a bundle with it is
uploaded, so change it in `mobile/app.json` (`android.package`) before the first upload if the
company wants a different one.

## 1. Host the server

A store build cannot find the server through the laptop, the way the development build does. It needs
a fixed https address. `render.yaml` at the repository root deploys the backend and the web app to
Render's free plan, with the fictional demo firm and clients.

1. Sign in at render.com, choose **New > Blueprint**, and connect the `wildcatterventures/Advisly`
   repository.
2. When asked, set `DEMO_PASSWORD` to a new password for the seeded fictional accounts. Leave
   `DEMO_LOGIN` off.
3. When the deploy finishes, open `https://<service>.onrender.com/healthz`. It should answer.
4. Set `APP_URL` to that same address in the service's environment, so reset emails link back to it.

The free plan sleeps after 15 minutes without traffic, and the first request after that takes up to
a minute. Open the address once before a demo or a Play review.

## 2. Point the app at it

In `mobile/eas.json`, replace both `https://REPLACE-WITH-HOSTED-SERVER` values with the Render
address (no trailing slash). The build stops early with a clear message if this is not done
(`mobile/scripts/check-release-env.mjs`).

## 3. Build the bundle

From `mobile/`, signed in to Expo:

```
npx eas-cli build --platform android --profile production
```

On the first build, answer **Yes** when Expo offers to generate a new Android keystore. Expo keeps it,
and every later build must be signed with it. The build takes about 10 to 30 minutes, depending on the
queue. When it finishes, download the `.aab` from the link it prints.

To try the same build on an emulator first, build an installable `.apk` with `--profile preview`, then
drag the `.apk` onto a running Android Studio emulator.

## 4. Play Console

1. **Create app**: name *Advisly*, default language English (India), *App*, *Free*.
2. **Testing > Internal testing > Create new release**: upload the `.aab`, add release notes, save,
   then add testers by email on the *Testers* tab and roll out. Internal testing does not need
   Google's review or the 14-day closed test, and testers usually get it within minutes.
3. **App content** (needed before closed testing or production):
   - Privacy policy: `https://<service>.onrender.com/privacy/`
   - App access: give the reviewers a fictional client login from `docs/DEMO_SCRIPT.md` with the
     `DEMO_PASSWORD` you set.
   - Ads: no.
   - Target audience: 18 and over.
   - Content rating: complete the questionnaire. The app has no violence, gambling or user-to-user
     chat.
   - Financial features: describe it as investment advisory software for registered firms. It holds
     no money, places no real trades, and runs on fictional data with sandboxed providers.
   - Data safety: the app collects name, email, phone, date of birth, PAN and Aadhaar card photos, a
     face photo and video frames for the identity check, risk-profile answers, and holdings. All of it
     is sent over https to the firm's server. It is not shared with third parties or used for ads.
4. **Store listing**: `mobile/store/play-icon-512.png` (icon), `mobile/store/feature-graphic-1024x500.png`
   (feature graphic), and at least two phone screenshots taken from the emulator.

## Known gaps before a public release

- Play requires apps that let people open an account to also let them delete it, in the app and
  through a web link. Advisly has no account deletion yet.
- `DEMO_MODE` and `DEMO_SIGNUP` must be off wherever real clients sign up (see the README's demo
  settings).
- The provider integrations (Aadhaar OTP, DigiLocker, CKYC/KRA, eSign, video KYC) are sandboxed.
