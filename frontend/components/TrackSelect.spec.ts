import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import TrackSelect from "./TrackSelect.vue";
import { useMediaStore } from "@/stores/media";

const MODEL = "UVR_MDXNET_KARA_2.onnx";
const audio = new Blob(["audio"], { type: "audio/mpeg" });

const BSelect = {
  props: ["modelValue"],
  emits: ["update:modelValue"],
  template: `<select :data-value="modelValue"><slot /></select>`,
};

function mountSelect(props: InstanceType<typeof TrackSelect>["$props"]) {
  const wrapper = mount(TrackSelect, { props, global: { stubs: { BSelect } } });
  const groups = wrapper.findAll("optgroup").map((group) => ({
    label: group.attributes("label"),
    values: group.findAll("option").map((option) => option.attributes("value")),
  }));
  return { groups, selected: wrapper.find("select").attributes("data-value") };
}

describe("TrackSelect", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const mediaStore = useMediaStore();
    mediaStore.putTrackPair(MODEL, { vocals: audio, backing: audio });
    mediaStore.putTrackPair("file:vocals/mine.mp3", { vocals: audio, backing: new Blob() });
  });

  it("offers the stems of one kind by their sources", () => {
    expect(mountSelect({ kind: "vocals" }).groups).toEqual([
      { label: "Vocals · lead only", values: [MODEL] },
      { label: "Vocals · uploaded", values: ["file:vocals/mine.mp3"] },
    ]);
    expect(mountSelect({ kind: "backing" }).groups).toEqual([
      { label: "Backing · with backing vocals", values: [MODEL] },
    ]);
  });

  it("tells a model's two stems apart when it offers both kinds", () => {
    expect(mountSelect({ kind: ["vocals", "backing"] }).groups).toEqual([
      { label: "Vocals · lead only", values: [`vocals:${MODEL}`] },
      { label: "Vocals · uploaded", values: ["file:vocals/mine.mp3"] },
      { label: "Backing · with backing vocals", values: [`backing:${MODEL}`] },
    ]);
  });

  it("shows the picked stem, or the first option when that stem is gone", () => {
    const selected = (modelValue: InstanceType<typeof TrackSelect>["$props"]["modelValue"]) =>
      mountSelect({ kind: ["vocals", "backing"], includeAuto: true, modelValue }).selected;

    expect(selected(`backing:${MODEL}`)).toBe(`backing:${MODEL}`);
    expect(selected("file:backing/gone.mp3")).toBe("auto");
  });
});
