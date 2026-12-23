import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { build, normalizePath } from "vite";
import { expect, it } from "vitest";

const FRONTEND = normalizePath(resolve(import.meta.dirname, ".."));
const DMS_CORE = `${FRONTEND}/node_modules/@antelopejs/dms/frontend-vue/layers/dms-core`;
const ZOD = /\/node_modules\/zod\//;

/** Each module the static imports of `dms.frontend.ts` reach, with the modules it imports: a real build that follows no `import()`. */
async function entryImports(): Promise<Map<string, readonly string[]>> {
	const imports = new Map<string, readonly string[]>();
	await build({
		root: FRONTEND,
		configFile: false,
		logLevel: "silent",
		resolve: { alias: { "#dms-core": DMS_CORE } },
		plugins: [
			vue(),
			{
				name: "test:static-imports",
				resolveDynamicImport: () => ({ id: "lazy", external: true }),
				moduleParsed: ({ id, importedIds }) => {
					imports.set(id, importedIds);
				},
			},
		],
		build: {
			write: false,
			lib: { entry: `${FRONTEND}/dms.frontend.ts`, formats: ["es"] },
			rollupOptions: { external: ["#dms/frontend-module"] },
		},
	});
	return imports;
}

it("keeps zod out of the script every page loads (fails when a file the entry imports statically imports it, or imports a file that does)", async () => {
	const imports = await entryImports();
	expect([...imports.keys()]).toContain(
		`${FRONTEND}/app/runtime/session-gate.ts`,
	);
	const zodImporters = [...imports]
		.filter(([id, ids]) => !ZOD.test(id) && ids.some((to) => ZOD.test(to)))
		.map(([id]) => id.replace(`${FRONTEND}/`, ""));
	expect(zodImporters).toEqual([]);
});
