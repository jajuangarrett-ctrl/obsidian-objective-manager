import AppKit

let root = CommandLine.arguments.dropFirst().first ?? NSHomeDirectory() + "/FJG Vault"
let vault = URL(fileURLWithPath: root).standardizedFileURL.resolvingSymlinksInPath()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.finishLaunching()
app.activate(ignoringOtherApps: true)

// Standard Additions limits displayDialog to three buttons.
let dialog = NSAlert()
dialog.messageText = "Save Mail to FJG Vault"
dialog.informativeText = "Choose where to save the message and its attachments."
dialog.icon = NSWorkspace.shared.icon(forFile: "/System/Applications/Mail.app")
dialog.addButton(withTitle: "Search Objectives and Actions…")
dialog.addButton(withTitle: "Paste Folder Path")
dialog.addButton(withTitle: "Browse Folders…")
dialog.addButton(withTitle: "AI Search…")
dialog.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
func installEditMenu() {
    let edit = NSMenu(title: "Edit")
    for (name, selector, key) in [("Paste", #selector(NSText.paste(_:)), "v"),
                                  ("Copy", #selector(NSText.copy(_:)), "c"),
                                  ("Cut", #selector(NSText.cut(_:)), "x"),
                                  ("Select All", #selector(NSText.selectAll(_:)), "a")] {
        edit.addItem(withTitle: name, action: selector, keyEquivalent: key)
    }
    let menu = NSMenu()
    menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "").submenu = edit
    app.mainMenu = menu
}
if CommandLine.arguments.contains("--ai-picker") {
    installEditMenu()
    print(AIFolderPicker().choose(vault: vault))
    exit(0)
}
switch dialog.runModal() {
case .alertFirstButtonReturn:
    installEditMenu()
    print(ObjectivePicker().choose(vault: vault))
case .alertSecondButtonReturn: print("paste")
case .alertThirdButtonReturn: print("browse")
case NSApplication.ModalResponse(rawValue: NSApplication.ModalResponse.alertThirdButtonReturn.rawValue + 1):
    installEditMenu()
    print(AIFolderPicker().choose(vault: vault))
default: print("cancel")
}
