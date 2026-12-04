# Medical Circulator: Project Status and Onboarding

As of 2026-12-04, version commit `2b4bc47` (deployed build id 1796357112477). For new team members catching up on the project.

## What the app does

Vessel lesion measurement and FFR estimation. The user loads a 3D vessel model, clicks two points (① and ②) around a lesion, and the app measures the vessel between them and calculates the FFR with the client's cubic-diameter formula. Results are saved per folder and can be opened again with 編集.

Live site: https://medical-circulator-v2.app.sys4tr.com (sign-in needed).

## Where the project stands

The PoC is finished and was handed to the client. On 2026-12-04 Aki-san received three deliverables, all on commit `2b4bc47`, and is checking them:

| Deliverable | What it is |
|---|---|
| Basic Design Document | What the system does, screens, data, formula, limits (English, Word) |
| PoC System Package | Source zip, ready-made build, `README.md` (setup, run, tests, deploy), `build-comparison.txt`, sample models |
| Test Report | Every test and result, accuracy checks, the FFR check against all 2,840 rows of the client sheet, a test of the saved cross-section on the deployed system, known limitations |

The files are kept by Khushi (folder "Medical Circulator Deliverables"); ask for a copy. The package `README.md` is the best first read for running the code.

Final test run on this version: 116 unit tests and 70 browser tests, all passed.

## What the code does, in short

- **Measurement:** `src/lib/vesselSweep.ts` sweeps a cutting plane along the vessel's centre line between ① and ②, so the diameters, the narrowest area and the length do not depend on the camera or the exact click. `twoPointLesionMeasurement.ts` uses it and falls back to a screen-based method if the sweep cannot follow the vessel. Check against a vessel of known size: diameters within 1.6 %, minimum area within 2.5 % (very short narrowings up to 7 %).
- **FFR:** `src/lib/ffrCubicModel.ts` (56-term cubic in diameters, area, length and pressure). Inputs outside the trained range show a message instead of a number. The coefficients are kept at 17-digit precision and change only as a set. It reproduces all 2,840 rows of the client sheet to 5 × 10⁻⁷.
- **Editable values:** only the proximal and distal diameters can be edited by hand (they recalculate the stenosis rate and the FFR); the other values are read-only. ④ 計測 measures again and replaces edited diameters.
- **Saving and 編集:** 保存 stores ① ②, the camera, the blood pressure, ③ (cutting plane, depth, zoom) and the values as shown in one text column, `viewState` (`src/lib/savedViewState.ts`, limit 4096 characters). 編集 puts it all back (`ModelCanvas.tsx`, `LesionAnalysisPage.tsx`). Rows saved before 2026-11-30 have no ③ data; those before 2026-11-27 have no ① ② either.
- **Lists:** the 解析結果一覧 on the analysis screen, the folder's capture list and its 表示 window show the same ten columns from one definition, `src/lib/snapshotColumns.ts`. Keep it that way.
- **Users:** five categories (`system_admin`, `hospital_admin`, `hospital_user`, `learning_admin`, `learning_user`), see `src/types/user.ts`.
- **AI tiebreak:** the Appwrite function `functions/resolveProximityTiebreak` decides the order of ① and ② when the geometry cannot (confidence threshold 0.5, `PROXIMITY_TIEBREAK_MIN_CONFIDENCE` in `LesionAnalysisPage.tsx`). It is optional: without it the app works. The manual swap button was removed on 2026-11-26 at the client's request.
- **Main files:** `src/pages/LesionAnalysisPage.tsx` (the analysis screen), `src/components/model-viewer/` (3D scene, slice, markers, FFR overlay), `src/lib/` (measurement, formula, translations, saved view state), `src/services/appwrite/` (backend wrappers).

## Known limitations (see section 6 of the Test Report)

1. The formula is reproduced, not clinically validated; it is for LAD lesions and trained only inside the ranges in the design document.
2. The order of ① and ② near bifurcations has not been tested on real bifurcations.
3. A real scan has no known true size, so accuracy is shown on a test tube and by recomputing the real model independently.
4. The automated tests use a fake Appwrite. The real server, its permissions and the deployed build are not covered by them, so check them by hand after a deploy.
5. English texts: the Help page and parts of user management, conference, documents and sign-in are only partly translated.
6. Tested with Microsoft Edge only (software WebGL). On a very busy PC the browser tests can time out; use `--workers=1` or `--workers=2`.

## Working with the code

- **Stack:** Vite, React 19 and TypeScript, Tailwind 4, three.js (react-three-fiber), and a self-hosted Appwrite (TablesDB, not the deprecated Databases API).
- **Set up:** follow `README.md` of the package (Node 22 or newer, `npm ci`, copy `.env.example` to `.env`, fill the five values). The unit tests need a `.env` file to exist (any values).
- **Running locally:** `npm run dev`. On the maintainer's machine it is broken by an unrelated stray nested `node_modules`; if it fails for you too, use `npm run build` and then `npm run preview -- --port 5173`.
- **Verifying changes:** always run `npm run build`. Bare `tsc --noEmit` is a no-op on this repo's solution-style tsconfig and misses real errors that then break the deploy.
- **Unit tests:** `npm test` (vitest).
- **End-to-end tests (Playwright):** `npm run test:e2e` builds the app into `dist-e2e` with fake Appwrite settings (`.env.e2e`), serves it and drives Edge (`PW_CHANNEL=chrome` for Chrome). Every Appwrite request is answered by an in-memory fake (`e2e/support/fakeAppwrite.ts`), and any other host is refused, so no server or password is involved. The tests on the real model need the sample file (`REAL_STL`, see the package README) and are skipped without it. Add a test in `e2e/*.e2e.ts` when you fix a bug. Tests that click in the 3D view must wait for the canvas to reach its real size and for the model to stop moving (helpers `uploadModel` and `modelSettled` in `e2e/app.e2e.ts`), or they click in the wrong place on a busy PC.
- **`npm run check:browser`** refers to a tool (`dev/browser-check`) that is not in the repository. Ignore it; use the Playwright tests.
- **Text changes:** any change to a UI text must also update the Help page (`src/pages/HelpPage.tsx`), the English translation (`src/lib/translations.ts`) and the Translation Google Sheet.
- **Animations:** timings and presets are in `src/lib/motion.ts`; the button press effect is in `src/index.css`. Anything `position: fixed` (dialogs, toasts, loading screens) must be rendered into `<body>` with `createPortal`, as `Modal` is, or it slides with the page.

## Appwrite projects

There are two, and changes do not sync between them:

- **Production** (self-hosted, `app.sys4tr.com`, project `6a85582b0023b5c32287`). The live site is `medical-circulator-v2.app.sys4tr.com`. Test anything that involves the AI tiebreak here; the function exists only here.
- **Development:** the old Appwrite Cloud dev project no longer exists (it answers `project_not_found`), so a `.env` that still points at it cannot log in. For local work use an Appwrite in Docker or a new project, set up as below.

### A local or new Appwrite project

- **Schema script:** `npm run appwrite:schema` (`scripts/setup-appwrite-schema.mjs`) creates the database, tables, columns, indexes and buckets in an empty project, and optionally the first admin. It needs `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY` (and `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`). `--dry-run` only lists what it would do. It is safe to run again and refuses to run against `app.sys4tr.com`. Add a Web platform for the host the app runs on (for example `localhost`) in the console by hand.
- **Local Appwrite in Docker:** serves the console at `http://localhost:8080/console` and the API at `http://localhost:8080/v1`. Create a project and an API key, run the script, set `VITE_APPWRITE_ENDPOINT` and `VITE_APPWRITE_PROJECT_ID` in `.env` and rebuild (the values are baked into the build). Delete the API key afterwards. A default server limits one file to about 30 MB.
- **New columns:** the schema exists only in each project's console. When the code starts to write a new column, add it to the script **and** to the production console by hand (for example `learning_content_frames.viewState`, string 4096, optional). Without the column production refuses the row; 保存 retries without `viewState`, but other new columns would break saving.

## Deploy

- Push to the `development` branch of `timeriver/medical-circulator`. That runs `.github/workflows/deploy.yml`, which publishes the site (`appwrite push site`) and the function.
- The repo has two remotes: `origin` (`gamenic-khushi/MedicalCirculator`) and `timeriver` (`timeriver/medical-circulator`). The usual push is `git push origin main` and `git push timeriver main:development`.
- **Build id:** every build gets its own id, the time it was made (`dist/version.json`). It also changes the file names of the main script and one lazily loaded script, so two builds of the same commit are identical apart from those names.
- **Config file:** the Appwrite CLI reads only `appwrite.config.json`. Add any new site or function there. An `appwrite.json` is ignored; that caused "Function not found" on every function deploy until it was merged on 2026-10-01.
- **CLI version:** keep CI pinned at `appwrite-cli@17.4.0`. Version 26.0.0 turns a missing `rules.read` scope into a hard failure on the site push, and self-hosted keys cannot be granted that scope.
- **Checking a deploy:** open `/version.json` on the live site and compare the id. For the function, open the Appwrite console, Functions, `resolveProximityTiebreak`, and confirm the active deployment is recent with source "CLI". Do not rely on a green CI run alone.
- **CI warnings to handle eventually:** the Node 20 actions deprecation, and `ubuntu-latest` moving to a newer Ubuntu.

## Where the history is

- **Q＆A/Tasks tab of the shared design sheet** ("MedicalCirculator - 高山様 - 設計書 - 血管判別システム"): every client request and what was done, items 1 to 121, with commits. Read it to learn why things are the way they are. Other tabs: Translation (UI texts), UI-Function, UI-Messages, UI Adjustment, MTG, 全件計算 (the client's 2,840 formula rows).
- **git log:** commit messages say what changed and why, and name the client request.

## Access you'll need

- GitHub access to both repositories.
- The Appwrite console (`app.sys4tr.com`), by invitation of an owner.
- The shared design sheet and the Translation sheet.
- **Secrets:** do not paste API keys, passwords or tokens in chat or in the repository. The TypeSafe key lives in the Appwrite function's environment variables, and the CI keys live in GitHub Actions secrets.

## Communication

Use the group chat for all project-related communication. Aki-san's requests and review feedback arrive there. Meetings can be arranged as needed.
