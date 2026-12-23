const { execFile } = require("node:child_process");

const psCmd =
	"Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | " +
	"Where-Object { $_.CommandLine -like '*com.expdare.t3deck.sdPlugin*' } | " +
	"Select-Object -ExpandProperty ProcessId";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pluginPids() {
	return new Promise((resolve, reject) => {
		execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd], { windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => {
			if (err) return reject(new Error(stderr || err.message));
			resolve(
				stdout
					.split(/\r?\n/)
					.map((l) => Number.parseInt(l.trim(), 10))
					.filter((pid) => Number.isInteger(pid) && pid > 0),
			);
		});
	});
}

// Stream Deck may be between two plugin launches, so look again for a few seconds before giving up.
async function waitForPids(exclude, tries) {
	for (let i = 0; i < tries; i++) {
		const pids = (await pluginPids()).filter((pid) => !exclude.has(pid));
		if (pids.length) return pids;
		await sleep(1000);
	}
	return [];
}

(async () => {
	const pids = await waitForPids(new Set(), 5);
	if (pids.length === 0) {
		console.log("No running com.expdare.t3deck.sdPlugin node.exe process found.");
		return;
	}
	for (const pid of pids) {
		process.kill(pid);
		console.log(`Stopped plugin node.exe (PID ${pid}).`);
	}
	const next = await waitForPids(new Set(pids), 15);
	console.log(next.length ? `Stream Deck restarted the plugin (PID ${next.join(", ")}).` : "Stream Deck has not restarted the plugin yet; is Stream Deck running?");
})().catch((err) => {
	console.error(`Failed to inspect plugin processes: ${err.message}`);
	process.exit(1);
});
