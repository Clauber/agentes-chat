import { expect, test } from "bun:test";
import { initLiveDoc } from "@agenteschat/live";
import { addSlide, deleteSlides, slideIdsOf } from "@agenteschat/live/slides";
import { openLive } from "../live";
import { Stacked } from "../native";
import { controls, on, press, show, until } from "../render";

const { ShowScreen } = await import("../../src/features/live-files/slides/ShowScreen");
const { SlidesScreen } = await import("../../src/features/live-files/slides/SlidesScreen");
const { default: ShowRoute } = await import("../../app/(app)/(main)/slides-show/[id]");

const slides = () =>
  on()
    .getAllByRole("img")
    .map((slide) => slide.getAttribute("aria-label"));

test("while slides are presented, a screen reader hears which slide it is, then the slide's own words", async () => {
  await openLive("slides", (id) => <ShowScreen id={id} at={null} follow={null} />, {
    init: (doc) => {
      initLiveDoc(doc, "slides", {});
      deleteSlides(doc, slideIdsOf(doc), null);
      addSlide(doc, { layout: "title-body", title: "The plan", body: "Open in May" }, null);
      addSlide(doc, { layout: "title-only", title: "Questions" }, null);
    },
  });
  await until(() => expect(slides()).toEqual(["Slide 1 of 2\nThe plan\nOpen in May", "Slide 2 of 2\nQuestions"]));
});

test("with no slide to show, the way out is there", async () => {
  await show(<ShowScreen id="gone" at={null} follow={null} />, {});
  expect(controls()).toContain("Exit");
});

test("whoever one follows is named with the controls, and the slide is seen whole without them", async () => {
  let first = "";
  const page = await openLive(
    "slides",
    (id) => <Stacked first={<SlidesScreen id={id} slide={null} />} screens={{ "/slides-show/[id]": ShowRoute }} />,
    {
      init: (doc) => {
        initLiveDoc(doc, "slides", {});
        [first = ""] = slideIdsOf(doc);
      },
    },
  );
  await page.here({ kind: "person", id: "u-joao" }, { mode: "viewing", presenting: { slide: first, since: 1 } });
  await press("Follow");
  await until(() => expect(controls()).toContain("Stop"));
  const slide = () => press(on().getByRole("img", { name: /^Slide 1 of 1/ }));
  await slide();
  await until(() => expect(controls()).not.toContain("Stop"));
  await slide();
  await until(() => expect(controls()).toContain("Stop"));
});
