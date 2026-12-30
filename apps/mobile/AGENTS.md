# apps/mobile: the phone app

Expo and React Native for iOS and Android. Its kit is `src/ui` (exported from `src/ui/index.ts`): one look on both
systems (ADR 0339), over each one's own switches, alerts, menus, icons, keyboard, scrolling and way back. From
`packages/ui` it takes only logic and drawings (faces, sky, search, widgets), never a component. Each rule names its
check. [advisory]: nothing fails yet.

- A screen stands on one of the five moulds: a place (`features/shared/PlaceScreen.tsx`), a page (`PaperScreen.tsx`, or
  `PaperList.tsx` when its rows are too many to be drawn whole; one that scrolls its own way takes their parts from
  `PaperPage.tsx`: `usePaper`, `PaperHead`, `PaperBar`), an agent's page (`SkyPage.tsx`), a sheet (`SheetScreen` with
  `SheetTitle` and `SheetFoot`, or `useSheet` over a page), a menu at the finger (`pickOne`, `showActionSheet`). One or
  several of a list are picked where one pressed (`pickOne`, `pickSeveral`, with the options of
  `features/shared/pick-options.ts`), never on a page of their own. What floats at a page's foot is one `Dock` that
  takes the shape of what is in one's hands, or the page's one action (`foot`), never a second bar. No soft card inside
  another, no drawn window of another app around a page. [advisory]
- Build screens from `src/ui` (`Button`, `IconButton`, `Toggle`, `Segmented`, `SearchField`, `Grouped`, `ListRow`,
  `Sheet`, `Text`), never a raw `Pressable`, `TextInput` or `Switch` in a feature. [advisory]
- What none of those draws is pressed through the kit's `Pressable`, not React Native's: where something scrolls, a
  short flick can lift before the list takes it over, and React Native's presses what it began on. The kit's tells a
  tap by how far the finger went (`src/ui/tap.ts`). What stands over a list without being in it says so with
  `OverList`. [advisory]
- Spacing is `SPACE` (4, 8, 12, 16, 24, 32) and the rhythm in `src/ui/rhythm.ts` (`SCREEN_X`, `CARD_PAD`, `TOOL_H`,
  `TOUCH`, `GROUPED_ROW`, `SHEET_X`, `SHEET_GAP`). [`test/rhythm.test.ts`]
- The spacing counter: per file, the paddings, margins and gaps written as a number off `SPACE`, in
  `test/spacing-ratchet.json`. CI fails when a file's count rises above the committed one; a new file starts at none.
  `UPDATE_SPACING=1 bun test test/rhythm.test.ts` (from `apps/mobile`) writes today's counts, higher or lower, so a
  raised count shows only in the JSON's diff: lower it after moving a screen onto the scale, never raise it.
  [`test/rhythm.test.ts`]
- Text through `Text` and its variants on each system's type scale, never a `fontSize` of a screen's own.
  [`test/type-scale.test.ts` holds the scale; a raw size in a screen is advisory]
- Colours from the theme (`src/ui/theme.tsx`), in both themes. [advisory]
- Loading is the list's shape (`SkeletonList`, `useFirstLoad`, `Refreshing`), never a bare `ActivityIndicator`; a
  failure is `LoadFailed` with its retry; empty is `EmptyState`. [`test/features/ai-screens-standard.test.ts` for the AI
  and usage screens, `test/refreshing-lists.test.ts`; advisory elsewhere]
- Pending: the controls inside `<Locked when={pending}>`, the action a `Button loading`, a real Cancel outside the lock,
  the lock inside a ScrollView, never around it. [advisory]
- A plain `View` around a field or a long list whose `pointerEvents`, `aria-hidden`, opacity or modal flag changes while
  they are mounted is `collapsable={false}`. React Native draws no native view for a layout-only one, so the change
  makes one and moves every child into it: the field loses the keyboard, the list is drawn again. [advisory]
- A view that holds others at places outside its own box takes `HOLDER` (`features/live-files/shared/holder.ts`), never
  a size of 0 by 0: an iPhone hands it the native view of one that left, which keeps the shape that one was cut to.
  [`test/source-rules.test.ts`]
- A view that is scaled within a scaled one, or holds one, takes `flat` (`src/ui/flat.ts`), never a `scale`: that one
  stretches the depth too, and an iPhone draws the words in two of them at one dot a point. [`test/source-rules.test.ts`
  for `features/live-files` and `features/files`]
- What runs on the UI thread is written after what it uses, calls only worklets and never a function that came by a prop
  or a hook: the app closes at the first touch, and no other test sees it. [`test/ui-thread.test.ts`,
  `test/worklet-defaults.test.ts`]
- An animated style stays on its view for as long as the view does, resting on values: taken off, the view keeps the
  last frame. A mounted view's `flexBasis` never changes either (React Native keeps the first): use `width`. [advisory]
- What a finger presses stays within its parents' boxes where an animation takes it, or Android hears nothing: the moved
  `Animated.View` stands outside, its `GestureDetector` inside. A handle near a side of the screen holds an `EdgeGrip`,
  or the way back takes the finger. [advisory]
- What draws a whole place, or asks the server by itself, never reads the focus with `useIsFocused`: a conversation
  opened over the tabs changes it above every one of them, and a hidden place whose lists had gone old is drawn whole
  behind the one coming in. `useFocusHeard` hears it (`useFocusTold` for who only asks, `features/shared/focus.ts`). A
  part that draws nothing may read it. [advisory; `test/features/bar-drawn.test.tsx` for the places]
- `useFocusEffect` comes from `expo-router/react-navigation`: the router's own draws its caller once more, whole, right
  after its first time. Only what sends the person on as the app starts waits for the router. [biome,
  `noRestrictedImports`]
- A field lets go of the keyboard first and the page changes after it (`onceDrawn` in
  `features/shared/KeepsKeys.tsx`), or what floats over the keyboard jumps. Glass comes and goes by its `on`,
  never by an opacity. [advisory]
- What takes the clock and the battery away, or their colours, asks through `StatusBar` (`expo-status-bar`): on the
  iPhone the app's window answers for it, and a window of our own over it answers as the app's does (`MenuWindow` in
  `modules/finger-menu`), or the phone's look shows while it is up (ADR 0310). [advisory]
- Words in a box of a set height are given all the height they take (`RichBlock`), and the box cuts what passes it: an
  iPhone otherwise cuts the last line in the middle of a word. A box with a `maxHeight` hands it down as well, so a long
  text in it measures no taller than the cut. One that asks how tall its text is, to offer the rest, cuts it with
  `overflow: "scroll"` (`Excerpt`) or a point past what it asks (`PAST_RULE`). [advisory]
- Every word through `t()`: no literal JSX text, `accessibilityLabel`, `placeholder` or `title`. [`test/i18n-guard.test.ts`]
  Keys in `src/i18n/keys.en.ts` and `keys.pt-BR.ts` (the app) or `src/features/i18n` (features), every ready language
  too; no semicolon, no em dash. [`test/i18n-keys.test.ts`]
- Test a screen's decision (which rows, which words, what is allowed) as a value from its feature's `logic.ts`, never by
  reading the app's source as text. When the risk is in the wiring (who sees a row or may press it, what a press sends
  or asks first, a list that didn't load), draw the real screen with `show` from `test/render.tsx` and look for roles,
  names and words: `test/features/agent-rights.test.tsx` is an example. Layout, colors and gestures need a phone.
  [counter `phone-source-reads`, `apps/web/test/text-pin-ratchet.test.ts`: it runs only when web or shared code
  changes, so a phone-only change is not checked and the next web pull request fails instead]
- A web change has a twin here and the other way round: change both, or say why with a `Web:` or `Phone:` line in the
  pull request. [advisory]

- `app/` and `src/` never import `pictures/` or the web tests' fakes: the timing builds swap them in. [step "No made-up
  data in a phone store build" of CI's "Test (new event dialog, phone, desktop)" job reads the store bundle's source map]

What nothing checks: the phone has no layout (geometry) check and no layout-shift check.
How a screen looks on a real iPhone and Android phone, in light and dark, at the largest text size, is checked by a
person. Measuring builds (`EXPO_PUBLIC_PERF_LOG=1`) open the kit's preview screens at `agenteschat://preview/kit`
(`app/preview/kit`). Phone tests run in CI's "Test (new event dialog, phone, desktop)" job; locally one file at a time,
from the repository's root (`bun test ./apps/mobile/test/features/<file>`), where the tests' DOM is set up. Tests of
other packages read these sources too: `apps/web/test/{i18n-guard,text-pin-ratchet}.test.ts`, `packages/i18n/test`,
`packages/engine/test/surfaces-no-pin.test.ts` and `packages/ui/test/{watch-accessories,app-icons}.test.ts`.
