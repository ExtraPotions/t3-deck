const { execFile } = require("node:child_process");

const psCmd =
	"Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | " +
	"Where-Object { $_.CommandLine -like '*com.expdare.t3deck.sdPlugin*' } | " +
	"Select-Object -ExpandProperty ProcessId";

execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd], { windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => {
	if (err) {
		console.error(`Failed to inspect plugin processes: ${stderr || err.message}`);
		process.exit(1);
	}
	const pids = stdout
		.split(/\r?\n/)
		.map((l) => Number.parseInt(l.trim(), 10))
		.filter((pid) => Number.isInteger(pid) && pid > 0);
	if (pids.length === 0) {
		console.log("No running com.expdare.t3deck.sdPlugin node.exe process found.");
		return;
	}
	for (const pid of pids) {
		process.kill(pid);
		console.log(`Stopped plugin node.exe (PID ${pid}); Stream Deck will restart it if running.`);
	}
});
