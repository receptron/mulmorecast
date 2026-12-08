// Run as a child process under hide_face_packages.mjs: makes a thumbnail with faces "none" and prints the result.
import { builtinToolkit } from "../../src/providers/load_toolkit.js";
import { type CommandRunner, runCommand } from "../../src/run_command.js";
import { makeThumbnailFor } from "../../src/steps/output_steps.js";

const [inputPath = "", outputDir = "", reply = "", faces = "none"] = process.argv.slice(2);
const withFakeClaude: CommandRunner = async (command, args, input) => (command === "claude" ? reply : runCommand(command, args, input));
const result = await makeThumbnailFor({ inputPath, outputDir, faces: faces === "detect" ? "detect" : "none" }, builtinToolkit(withFakeClaude));
process.stdout.write(JSON.stringify(result.thumbnail));
