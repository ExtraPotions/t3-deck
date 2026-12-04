const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadSource(name, mocks = {}, extraGlobals = {}) {
	const exports = {};
	const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src", `${name}.ts`), "utf8"), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
	}).outputText;
	vm.runInNewContext(code, {
		exports,
		process,
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		URL,
		URLSearchParams,
		AbortSignal,
		fetch,
		WebSocket,
		console,
		...extraGlobals,
		require: (id) => {
			if (id in mocks) return mocks[id];
			if (id.startsWith("./")) return loadSource(id.slice(2), mocks, extraGlobals);
			return require(id);
		},
	});
	return exports;
}

module.exports = { loadSource };
