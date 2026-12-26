import Foundation
@main struct Tests {
    static func main() async throws {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent("fjg-ai-test-" + UUID().uuidString)
        defer { try? fm.removeItem(at: root) }
        let paths = ["02 Programs/Basic Needs/Childcare Assistance", "02 Programs/CalWORKs/Work Study", "03 Areas/Recruitment/Interviews", "03 Areas/Budget/Invoices", ".obsidian/hidden", "Users/test/FJG Vault/duplicate"]
        for path in paths { try fm.createDirectory(at: root.appendingPathComponent(path), withIntermediateDirectories: true) }
        try fm.createSymbolicLink(at: root.appendingPathComponent("external"), withDestinationURL: URL(fileURLWithPath: "/tmp"))
        let rows = MailFolderSearch.directories(vault: root)
        precondition(!rows.contains { ($0["folder"] ?? "").contains(".obsidian") || ($0["folder"] ?? "").contains("duplicate") || ($0["folder"] ?? "") == "external" })
        let ranked = MailFolderSearch.ranked(rows, query: "help for parents paying for child care", expansion: "childcare assistance student parents")
        precondition(ranked.first?["folder"] == paths[0])
        precondition(MailFolderSearch.ids("1, 3, 1, 999, 0", count: 4) == [0,2])
        precondition(MailFolderSearch.verifiedDirectory(vault: root, row: ["folder":paths[0]]) != nil)
        precondition(MailFolderSearch.verifiedDirectory(vault: root, row: ["folder":"../"]) == nil)
        precondition(MailFolderSearch.verifiedDirectory(vault: root, row: ["folder":"external"]) == nil)
        precondition(MailFolderSearch.verifiedDirectory(vault: root, row: ["folder":"missing"]) == nil)
        precondition(MailFolderSearch.merge(directories: rows, objectives: [["id":"1","folder":paths[0]],["id":"2","folder":paths[0]]]).filter { $0["folder"] == paths[0] }.count == 2)
        print("PASS local ranking, validation, hidden/symlink exclusion and objective preservation")
        if MailFolderSearch.appleAvailable() {
            let result = try await MailFolderSearch.search(query: "help for parents paying for child care", provider: .apple, vault: root, candidates: rows)
            precondition(result.rows.contains { $0["folder"] == paths[0] })
            precondition(result.rows.first?["folder"] == paths[0])
            print("PASS real Apple Intelligence search with synthetic folder catalogue; AI ranked=\(result.rankedByAI)")
        } else { print("SKIP Apple Intelligence unavailable") }
        if CommandLine.arguments.contains("--openai") {
            let result = try await MailFolderSearch.search(query: "help for parents paying for child care", provider: .openAI, vault: URL(fileURLWithPath: NSHomeDirectory() + "/FJG Vault"), candidates: rows)
            precondition(result.rows.first?["folder"] == paths[0])
            print("PASS OpenAI using existing settings and synthetic folder catalogue; AI ranked=\(result.rankedByAI)")
        }
    }
}
