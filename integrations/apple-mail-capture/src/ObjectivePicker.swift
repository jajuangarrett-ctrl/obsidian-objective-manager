import AppKit
import JavaScriptCore

typealias Row = [String: String]

struct Catalog {
    let vault: URL
    let index: JSValue
    let count: Int

    init(vault: URL) throws {
        self.vault = vault
        let settings = vault.appendingPathComponent(".obsidian/plugins/fjg-task-manager/data.json")
        let data = try JSONSerialization.jsonObject(with: Data(contentsOf: settings)) as? [String: Any]
        var roots = [String: String]()
        for key in ["activeRoot", "archiveRoot", "inboxRoot", "projectRoot"] {
            roots[key] = data?[key] as? String
        }
        let bundle = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("objectives.js")
        let context = JSContext()!
        context.evaluateScript(try String(contentsOf: bundle, encoding: .utf8))
        guard let api = context.objectForKeyedSubscript("FJGObjectives")?.invokeMethod("catalog", withArguments: [roots]),
              let locations = api.forProperty("roots")?.toArray() as? [String], context.exception == nil else {
            throw CocoaError(.fileReadCorruptFile)
        }
        index = api
        let prefix = vault.path + "/"
        for location in locations {
            let root = vault.appendingPathComponent(location)
            guard root.resolvingSymlinksInPath().path == root.path, root.path.hasPrefix(prefix),
                  let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isSymbolicLinkKey],
                                                             options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { continue }
            for case let url as URL in files {
                if url.lastPathComponent == "Subtasks" { files.skipDescendants(); continue }
                guard url.pathExtension == "md", url.path.hasPrefix(prefix) else { continue }
                let path = String(url.path.dropFirst(prefix.count))
                autoreleasepool {
                    guard api.invokeMethod("destination", withArguments: [path])?.isString == true,
                          (try? url.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == false,
                          let text = try? String(contentsOf: url, encoding: .utf8) else { return }
                    api.invokeMethod("add", withArguments: [path, text])
                }
            }
        }
        count = Int(api.invokeMethod("finish", withArguments: [])?.toInt32() ?? 0)
    }

    func search(_ query: String) -> (Int, [Row]) {
        let result = index.invokeMethod("search", withArguments: [query])
        return (Int(result?.forProperty("count")?.toInt32() ?? 0),
                result?.forProperty("rows")?.toArray() as? [Row] ?? [])
    }

    func allForAI() -> [Row] {
        index.invokeMethod("allForAI", withArguments: [])?.toArray() as? [Row] ?? []
    }

    func verifiedFolder(_ row: Row) -> String? {
        guard let path = row["path"], let id = row["id"], let folder = row["folder"] else { return nil }
        let file = vault.appendingPathComponent(path)
        let destination = vault.appendingPathComponent(folder)
        guard file.resolvingSymlinksInPath().path == file.path,
              destination.resolvingSymlinksInPath().path == destination.path,
              destination.path.hasPrefix(vault.path + "/"),
              let text = try? String(contentsOf: file, encoding: .utf8),
              index.invokeMethod("current", withArguments: [path, id, text, row["actionId"] ?? "", folder])?.toBool() == true else { return nil }
        return destination.path
    }
}

final class ObjectivePicker: NSObject, NSWindowDelegate, NSSearchFieldDelegate, NSTableViewDataSource, NSTableViewDelegate {
    private let window = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 680, height: 570),
                                 styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    private let field = NSSearchField()
    private let summary = NSTextField(labelWithString: "Loading objectives and actions…")
    private let table = NSTableView()
    private let destination = NSTextField(wrappingLabelWithString: "")
    private let save = NSButton(title: "Save to Objective", target: nil, action: nil)
    private var catalog: Catalog?
    private var rows = [Row]()
    private var choice = "cancel"

    func choose(vault: URL) -> String {
        window.title = "Search Objectives and Actions"
        window.delegate = self
        window.minSize = NSSize(width: 540, height: 390)
        window.isReleasedWhenClosed = false
        let content = window.contentView!
        field.placeholderString = "Search by objective, action, person, project or tag"
        field.controlSize = .large
        field.delegate = self
        field.sendsSearchStringImmediately = true
        summary.textColor = .secondaryLabelColor

        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("objective"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.headerView = nil
        table.rowHeight = 52
        table.style = .inset
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.doubleAction = #selector(doubleClick)
        table.columnAutoresizingStyle = .uniformColumnAutoresizingStyle
        scroll.documentView = table

        destination.font = .systemFont(ofSize: 12)
        destination.maximumNumberOfLines = 3
        destination.lineBreakMode = .byTruncatingMiddle
        destination.textColor = .secondaryLabelColor
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelSelection))
        cancel.keyEquivalent = "\u{1b}"
        save.target = self
        save.action = #selector(confirm)
        save.keyEquivalent = "\r"
        save.isEnabled = false
        let actions = NSStackView(views: [cancel, save])
        for view in [field, summary, scroll, destination, actions] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
            view.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20).isActive = true
            if view !== actions {
                view.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20).isActive = true
            }
        }
        NSLayoutConstraint.activate([
            field.topAnchor.constraint(equalTo: content.topAnchor, constant: 18),
            summary.topAnchor.constraint(equalTo: field.bottomAnchor, constant: 10),
            scroll.topAnchor.constraint(equalTo: summary.bottomAnchor, constant: 8),
            destination.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 10),
            destination.heightAnchor.constraint(equalToConstant: 46),
            actions.topAnchor.constraint(equalTo: destination.bottomAnchor, constant: 6),
            actions.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -16)
        ])
        window.center()
        window.makeFirstResponder(field)
        window.makeKeyAndOrderFront(nil)
        table.sizeLastColumnToFit()
        DispatchQueue.global(qos: .userInitiated).async {
            let loaded = try? Catalog(vault: vault)
            DispatchQueue.main.async {
                self.catalog = loaded
                self.refresh()
            }
        }
        NSApp.runModal(for: window)
        window.orderOut(nil)
        return choice
    }

    func controlTextDidChange(_ obj: Notification) {
        if catalog != nil { refresh() }
    }

    private func refresh() {
        let query = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let (total, found) = catalog?.search(query) ?? (0, [])
        if (catalog?.count ?? 0) == 0 {
            summary.stringValue = "No objectives loaded. Check Objective Manager or use Browse Folders."
        } else if query.isEmpty {
            summary.stringValue = "Type to find an objective or action for this message and its attachments."
        } else if total == 0 {
            summary.stringValue = "No matching objectives or actions. Try another name or keyword."
        } else {
            summary.stringValue = total > found.count ? "Showing \(found.count) of \(total) matches. Keep typing to narrow the list."
                : total == 1 ? "1 match" : "\(total) matches"
        }
        rows = found
        table.reloadData()
        select(0)
    }

    private func select(_ row: Int) {
        if rows.indices.contains(row) {
            table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
            table.scrollRowToVisible(row)
        } else { table.deselectAll(nil) }
        updateDestination()
    }

    private func updateDestination() {
        let row = table.selectedRow
        save.isEnabled = rows.indices.contains(row)
        save.title = save.isEnabled && rows[row]["kind"] == "action" ? "Save to Action" : "Save to Objective"
        destination.stringValue = save.isEnabled ? "Save in  " + rows[row]["folder"]! : ""
        destination.toolTip = destination.stringValue
    }

    func tableViewSelectionDidChange(_ notification: Notification) { updateDestination() }
    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let item = rows[row]
        let cell = NSTableCellView()
        let name = NSTextField(labelWithString: item["title"]!)
        name.font = .systemFont(ofSize: 14, weight: .medium)
        let info = NSTextField(labelWithString: item["detail"]!)
        info.font = .systemFont(ofSize: 12)
        info.textColor = .secondaryLabelColor
        for label in [name, info] {
            label.lineBreakMode = .byTruncatingTail
            label.translatesAutoresizingMaskIntoConstraints = false
            cell.addSubview(label)
            label.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 8).isActive = true
            label.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -8).isActive = true
        }
        name.topAnchor.constraint(equalTo: cell.topAnchor, constant: 6).isActive = true
        info.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 3).isActive = true
        cell.textField = name
        cell.toolTip = item["folder"]
        return cell
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
        switch command {
        case #selector(NSResponder.moveDown(_:)): select(min(table.selectedRow + 1, rows.count - 1))
        case #selector(NSResponder.moveUp(_:)): select(max(table.selectedRow - 1, 0))
        case #selector(NSResponder.insertNewline(_:)): confirm()
        case #selector(NSResponder.cancelOperation(_:)): cancelSelection()
        default: return false
        }
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        cancelSelection()
        return false
    }

    @objc private func cancelSelection() { NSApp.stopModal() }
    @objc private func doubleClick() { if table.clickedRow >= 0 { confirm() } }
    @objc private func confirm() {
        guard rows.indices.contains(table.selectedRow) else { return }
        guard let path = catalog?.verifiedFolder(rows[table.selectedRow]) else {
            summary.stringValue = "This objective or action changed or moved. Cancel and search again."
            save.isEnabled = false
            return
        }
        choice = path
        NSApp.stopModal()
    }
}
