import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DATA_DIR = join(homedir(), ".pi");
const SETTINGS_PATH = join(DATA_DIR, "pi-speedometer.json");

export function loadExtras(path = SETTINGS_PATH): boolean {
	try {
		return (JSON.parse(readFileSync(path, "utf8")) as { extras?: boolean }).extras !== false;
	} catch {
		return true;
	}
}

export function saveExtras(extras: boolean, path = SETTINGS_PATH): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify({ extras }, null, 2)}\n`);
}
