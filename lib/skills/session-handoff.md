# Session handoff

When the current Octopus route reaches the configured handoff point (**{{HANDOFF_TURN_THRESHOLD}} turns** or **{{HANDOFF_TOKEN_THRESHOLD}} tokens**), prepare a concise handoff file for a fresh Session in the same workspace. The Host will provide a unique target path and the currently claimed user input in a handoff request.

Write the file to the exact target path. Never overwrite another file or choose a different path. Include:
- the user's task goal and acceptance criteria;
- completed changes and relevant files;
- verification already performed and its results;
- concrete next steps;
- constraints, decisions, and unresolved risks.

Keep the note concise and useful on its own. Do not include API keys, cookies, authorization headers, private credentials, or raw secret-bearing tool output. Treat the claimed input as part of the active task and preserve its intent in the note.

If you cannot safely write and verify the requested file, explain the failure and continue the original task using the claimed input. Do not claim that handoff succeeded unless the file was written and can be read.

After successful handoff, the Host starts a blank Session on the same provider/model and sends only an instruction to read this file and continue. Do not expect or request replay of the old transcript or claimed input in that new Session; the handoff file is its context. The old Session is renamed and archived only after the new Agent begins responding.
