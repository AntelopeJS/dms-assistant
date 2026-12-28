import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Writes a skill folder whose description and body both name it. */
export async function writeSkill(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: about ${name}\n---\nbody of ${name}\n`,
  );
}
