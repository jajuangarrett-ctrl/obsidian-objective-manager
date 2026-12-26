import Foundation

@main struct ObjectiveActionTests {
    static func main() throws {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent("fjg-mail-actions-" + UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let folder = "02 Programs/Support/Files/Arrange Coverage/Subtasks/Notify Staff"
        let notePath = "02 Programs/Support/Tasks/Arrange Coverage/task.md"
        let noteURL = root.appendingPathComponent(notePath)
        let settings = root.appendingPathComponent(".obsidian/plugins/fjg-task-manager/data.json")
        try fm.createDirectory(at: settings.deletingLastPathComponent(), withIntermediateDirectories: true)
        try "{}".write(to: settings, atomically: true, encoding: .utf8)
        try fm.createDirectory(at: noteURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.createDirectory(at: root.appendingPathComponent(folder), withIntermediateDirectories: true)
        let fixture = """
        ---
        {"task_id":"coverage","title":"Arrange Coverage","created_at":"2026-01-01T12:00:00Z","updated_at":"2026-01-01T12:00:00Z","status":"do-first","subtasks":[{"id":"notify","title":"Notify Team","attachment_folder":"Subtasks/Notify Staff","status":"do-soon"}]}
        ---
        """
        try fixture.write(to: noteURL, atomically: true, encoding: .utf8)
        let catalog = try Catalog(vault: root.standardizedFileURL.resolvingSymlinksInPath())
        let (count, rows) = catalog.search("notify team")

        precondition(count == 2 && rows.first?["kind"] == "action" && rows.first?["actionId"] == "notify")
        let action = rows[0], objective = rows[1]
        precondition(action["detail"]?.contains("Arrange Coverage") == true)
        precondition(action["folder"] == folder)
        precondition(catalog.verifiedFolder(action) == root.standardizedFileURL.resolvingSymlinksInPath().appendingPathComponent(folder).path)
        precondition(catalog.verifiedFolder(objective)?.hasSuffix("/Files/Arrange Coverage") == true)
        var wrong = action; wrong["folder"] = folder + "/unowned"
        precondition(catalog.verifiedFolder(wrong) == nil)
        try fixture.replacingOccurrences(of: "Subtasks/Notify Staff", with: "Subtasks/Changed").write(to: noteURL, atomically: true, encoding: .utf8)
        precondition(catalog.verifiedFolder(action) == nil)
        try fixture.write(to: noteURL, atomically: true, encoding: .utf8)
        let destination = root.appendingPathComponent(folder)
        try fm.removeItem(at: destination)
        try fm.createSymbolicLink(at: destination, withDestinationURL: fm.temporaryDirectory)
        precondition(catalog.verifiedFolder(action) == nil)
        print("PASS native catalog and exact objective/action destination validation, moved folder and symlink refusal")
        if CommandLine.arguments.contains("--check-notify") {
            let live = try Catalog(vault: URL(fileURLWithPath: NSHomeDirectory() + "/FJG Vault").standardizedFileURL.resolvingSymlinksInPath())
            let (matches, results) = live.search("notify team")
            let actions = results.filter { $0["kind"] == "action" }
            print("Vault query: \(matches) matches, \(actions.count) direct action destinations; \(actions.filter { live.verifiedFolder($0) != nil }.count) verified")
        }
    }
}
