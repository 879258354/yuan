import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { SnapshotStore } from "../src"

function setup() {
  const root = mkdtempSync(join(tmpdir(), "yuan-snapshot-"))
  const workdir = join(root, "work")
  return { root, workdir }
}

describe("SnapshotStore", () => {
  test("restores modified files", async () => {
    const { root, workdir } = setup()
    try {
      const store = new SnapshotStore({ root: join(root, "snapshots"), workdir })
      mkdirSync(workdir, { recursive: true })
      writeFileSync(join(workdir, "a.txt"), "before")

      const meta = await store.create(["a.txt"], "edit")
      writeFileSync(join(workdir, "a.txt"), "after")
      expect(readFileSync(join(workdir, "a.txt"), "utf8")).toBe("after")

      expect(await store.restore(meta.id)).toBe(1)
      expect(readFileSync(join(workdir, "a.txt"), "utf8")).toBe("before")
      expect((await store.list())[0].id).toBe(meta.id)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("removes files created after the snapshot", async () => {
    const { root, workdir } = setup()
    try {
      const store = new SnapshotStore({ root: join(root, "snapshots"), workdir })
      mkdirSync(workdir, { recursive: true })

      const meta = await store.create(["new.txt"])
      writeFileSync(join(workdir, "new.txt"), "created")
      expect(existsSync(join(workdir, "new.txt"))).toBe(true)

      await store.restore(meta.id)
      expect(existsSync(join(workdir, "new.txt"))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("rejects paths outside the workdir", async () => {
    const { root, workdir } = setup()
    try {
      const store = new SnapshotStore({ root: join(root, "snapshots"), workdir })
      await expect(store.create(["../escape.txt"])).rejects.toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
