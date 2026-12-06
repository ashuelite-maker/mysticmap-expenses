# MysticMap Expenses: iOS and Android app

One Expo (React Native) codebase that builds the iPhone and Android apps. It talks to the same server as the web app (`../server`), so accounts, expenses, approvals and bills are shared between phone and web.

## What the app does

- **Sign in** with the same email and password as the web app. The session is kept in the phone's secure storage (Keychain / Keystore).
- **Expenses tab**: your expenses with totals waiting for approval and approved but not paid, search, and status filters. Finance and admins can switch to *Everyone*.
- **New expense**: take a photo of the bill with the camera, pick photos from the gallery, or attach a PDF (up to 5 per expense). Photos are shrunk on the phone before upload. Pick the date, category, merchant, currency and amount; for foreign currencies the app shows today's rate, lets you change it, and shows the INR amount. Save as a draft or submit for approval.
- **Expense details**: receipts (tap to open, save or share), the approval steps with who approved and their comments, and the full history. You can edit, submit, withdraw or delete your own expenses where allowed.
- **Approvals tab**: what is waiting for you, with a badge count on the tab. Approve with an optional comment, or reject with a reason. *My decisions* shows past decisions.
- **Finance**: *Mark as paid* on approved expenses.
- **Account**: profile, change password, sign out. People, departments, the approval matrix and exchange rates are managed in the web app by an admin.

## 1. Point the app at your server

Deploy the server first (see the main [README](../README.md): Render + Neon, both free). Then put its address in `app.json`:

```json
"extra": { "apiUrl": "https://mysticmap-expenses-xxxx.onrender.com" }
```

People can also change the server address on the sign-in screen (*Change*), which is handy for testing against a server on your own computer.

## Android test app: automatic, nothing to set up

Every time the phone app changes on `main`, GitHub builds a fresh Android app and publishes it here:

**https://github.com/ashuelite-maker/mysticmap-expenses/releases/download/android-latest/MysticMap-Expenses.apk**

Open that link on an Android phone and install it. The first time, Android asks you to allow installs from your browser. A newer build installs over the old one and keeps you signed in. To build it by hand: **Actions → Android APK → Run workflow** on GitHub (takes about 15 to 25 minutes).

This build is signed with the standard test key, which is fine for your team. For Google Play, build with EAS as described below. If the repository is private, the person downloading must be signed in to GitHub with access to it.

## iPhone test app: Expo Go, free

Apple only installs real apps through the App Store or TestFlight (paid developer account). For free testing, the app runs inside **Expo Go**:

1. Create a free account at [expo.dev](https://expo.dev/signup), then an access token at [expo.dev/settings/access-tokens](https://expo.dev/settings/access-tokens).
2. Add it to this repository as a secret named `EXPO_TOKEN`: [Settings → Secrets → Actions → New repository secret](https://github.com/ashuelite-maker/mysticmap-expenses/settings/secrets/actions/new).
3. On GitHub, open **Actions → iPhone preview (Expo Go) → Run workflow**. It takes a few minutes, and runs by itself whenever the phone app changes after that.
4. Open the [iPhone test app release](https://github.com/ashuelite-maker/mysticmap-expenses/releases/tag/expo-go-preview) on a computer. Install **Expo Go** from the App Store, sign in with the same Expo account, and scan the QR code with the iPhone camera.

Expo Go only opens apps owned by the account you are signed in with (or an Expo organization you belong to). To let colleagues test, create a free organization on expo.dev, add them as members, and transfer the project to it.

## Do it all from the browser (no installs on your computer)

The repository has a ready-made GitHub Codespace: a computer in the browser with Node.js and everything installed. The free GitHub plan includes a monthly allowance of Codespace hours, which is plenty for this.

1. On the repository page on GitHub, click **Code → Codespaces → Create codespace on main**. Wait for it to finish setting up (a few minutes the first time).
2. In the terminal at the bottom, type the commands from the sections below (they run inside the Codespace). Start with `cd mobile`.
3. When you are done, close the tab. Stop or delete the Codespace on github.com/codespaces so it doesn't use up your hours.

## 2. Try it on your phone (free, no developer accounts needed)

Needs Node.js 20 or newer.

```bash
cd mobile
npm install
npx expo start
```

In a Codespace, use `npx expo start --tunnel` instead, so your phone can reach it over the internet.

Install **Expo Go** from the App Store or Google Play, then scan the QR code shown in the terminal (iPhone: with the Camera app; Android: from Expo Go). The app opens inside Expo Go. Expo Go must support the app's Expo SDK version (58); the terminal warns you if it does not.

To test against a server running on your computer, start it with `npm start` in the repo root, then on the sign-in screen tap *Change* and enter `http://<your-computer's-LAN-IP>:3000`.

## 3. Build real apps and publish them

Builds run in Expo's cloud (EAS Build), so you do not need a Mac or Android Studio. Expo's free plan includes a limited number of builds each month, which is enough for this app.

One-time setup (in the `mobile` folder, on your computer or in a Codespace):

```bash
npx eas-cli@latest login      # your expo.dev username and password
npx eas-cli@latest init       # creates the Expo project and adds its id to app.json
```

The first Android build must be started this way, by hand, because it asks to create the app's signing key (answer **Yes**). Expo keeps that key safe for you; every later build reuses it. After `init`, commit the changed `app.json` (or send the project id to whoever maintains the repo). In the commands below, `eas` means `npx eas-cli@latest`.

### Android

- **Install directly, no store (free):** `eas build -p android --profile preview` produces an `.apk` link. Open it on an Android phone to install. Good for a small team.
- **Google Play:** needs a [Google Play developer account](https://play.google.com/console/signup) (one-time fee). Then `eas build -p android --profile production` and `eas submit -p android`.

### iPhone

Apple only allows installing apps through the App Store or TestFlight, which needs an [Apple Developer Program](https://developer.apple.com/programs/) membership (yearly fee).

```bash
eas build -p ios --profile production     # EAS creates the certificates for you
eas submit -p ios                         # uploads to App Store Connect / TestFlight
```

Invite your team in TestFlight for internal use, or submit for App Store review to publish it.

The app ids are `com.mysticmap.expenses` for both stores (`app.json`). Change them before the first store build if you want a different one; they cannot be changed after publishing.

### Updates

For changes to the app's JavaScript only, `eas update` pushes the new version to installed apps without a store review. Changes to native settings (permissions, app id, new native libraries) need a new build.

## Project layout

```
src/app/              Screens (Expo Router: each file is a route)
  _layout.tsx         Sign-in gate and stack navigation
  sign-in.tsx
  (tabs)/             Expenses, Approvals, Account tabs
  expense/new.tsx     New expense
  expense/[id]/       Expense details and edit
src/components/       Expense form, list row, shared UI
src/lib/              API client, session, formatting, receipt download
app.json              App name, ids, icons, permissions, server address
eas.json              Cloud build profiles (preview = Android APK, production = stores)
```

Checks: `npx tsc --noEmit`.
