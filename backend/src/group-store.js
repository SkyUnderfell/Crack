import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

export function createGroupStore(filePath) {
  return {
    async getGroupId() {
      try {
        const content = await readFile(filePath, "utf8");
        const stored = JSON.parse(content);
        return typeof stored.groupId === "string" ? stored.groupId : null;
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },

    async setGroupId(groupId) {
      if (
        typeof groupId !== "string" ||
        groupId.length === 0 ||
        groupId.length > 256
      ) {
        throw new Error("Invalid LINE group ID");
      }
      await mkdir(path.dirname(filePath), { recursive: true });
      const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
      const content = JSON.stringify({
        groupId,
        updatedAt: new Date().toISOString(),
      });

      try {
        await writeFile(temporaryPath, content, { encoding: "utf8", mode: 0o600 });
        await rename(temporaryPath, filePath);
      } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
    },
  };
}
