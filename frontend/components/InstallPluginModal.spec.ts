import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import Buefy from "buefy";
import InstallPluginModal from "@/components/InstallPluginModal.vue";
import type { InstalledPlugin } from "@/lib/effects/installed";
import { inspectPlugin } from "@/lib/effects/sandbox/inspect";
import { usePluginsStore } from "@/stores/plugins";

vi.mock("@/lib/effects/sandbox/inspect", () => ({ inspectPlugin: vi.fn() }));

const PLUGIN = { source: "code" } as InstalledPlugin;

/**
 * Open the dialog, paste code and click Install.
 */
async function mountInstalling() {
  const install = vi.spyOn(usePluginsStore(), "install").mockResolvedValue();
  const wrapper = mount(InstallPluginModal, {
    props: { modelValue: true },
    global: {
      plugins: [Buefy],
      stubs: { "b-modal": { template: "<div><slot /></div>" } },
    },
  });
  await wrapper.find("textarea").setValue("code");
  const button = wrapper.findAll("button").find((b) => b.text() === "Install")!;
  await button.trigger("click");
  return { wrapper, install };
}

describe("InstallPluginModal", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.mocked(inspectPlugin).mockReset();
  });

  it("installs the plugin and closes in one click", async () => {
    vi.mocked(inspectPlugin).mockResolvedValue(PLUGIN);
    const { wrapper, install } = await mountInstalling();
    await flushPromises();

    expect(inspectPlugin).toHaveBeenCalledWith("code");
    expect(install).toHaveBeenCalledWith(PLUGIN);
    expect(wrapper.emitted("update:modelValue")).toEqual([[false]]);
  });

  it("stays open and says what is wrong with the code", async () => {
    vi.mocked(inspectPlugin).mockRejectedValue(new Error("There is no code."));
    const { wrapper, install } = await mountInstalling();
    await flushPromises();

    expect(wrapper.text()).toContain("There is no code.");
    expect(install).not.toHaveBeenCalled();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });

  it("installs nothing when it is closed while the code is being read", async () => {
    let read = (_: InstalledPlugin) => {};
    vi.mocked(inspectPlugin).mockReturnValue(new Promise((resolve) => (read = resolve)));
    const { wrapper, install } = await mountInstalling();

    await wrapper.setProps({ modelValue: false });
    read(PLUGIN);
    await flushPromises();

    expect(install).not.toHaveBeenCalled();
  });
});
