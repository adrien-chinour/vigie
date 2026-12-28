import { expect, it, vi } from "vitest";
import { watchConnection } from "./connection.ts";

function setup(onLine: boolean, reachable: boolean) {
  const place = Object.assign(new EventTarget(), { navigator: { onLine }, reachable });
  const probe = vi.fn(() =>
    place.reachable ? Promise.resolve() : Promise.reject(new TypeError("Failed to fetch")),
  );
  const said: boolean[] = [];
  const watch = watchConnection((lost) => said.push(lost), place, probe);
  const settle = () => new Promise((done) => setTimeout(done));
  return { place, probe, said, watch, settle };
}

it("says when the connection goes, and when it comes back", async () => {
  const { place, said, watch, settle } = setup(true, true);
  await settle();
  expect(said).toEqual([]);
  place.navigator.onLine = false;
  place.reachable = false;
  place.dispatchEvent(new Event("offline"));
  await settle();
  expect(said).toEqual([true]);
  await watch.check();
  expect(said).toEqual([true]);
  place.navigator.onLine = true;
  place.reachable = true;
  place.dispatchEvent(new Event("online"));
  await settle();
  expect(said).toEqual([true, false]);
});

it("keeps showing a server of the same machine without a network", async () => {
  const { place, said, probe, settle } = setup(false, true);
  place.dispatchEvent(new Event("offline"));
  await settle();
  expect(probe).toHaveBeenCalled();
  expect(said).toEqual([]);
});

it("notices when it opens again that the network went meanwhile", async () => {
  const { place, said, settle } = setup(true, false);
  place.navigator.onLine = false;
  place.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(said).toEqual([true]);
});

it("stops when asked", async () => {
  const { place, said, watch, settle } = setup(true, false);
  watch.stop();
  place.navigator.onLine = false;
  place.dispatchEvent(new Event("offline"));
  await settle();
  expect(said).toEqual([]);
});
