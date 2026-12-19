import Cocoa
import WebKit

/// Ein Fenster, darin eine WebView mit der Oberfläche aus `web/`.
/// Swift kümmert sich nur um Dateien, Menü und Fenster.
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var web: WKWebView!
    /// Freie Abschnitte der oberen Leiste (x von/bis), von der Oberfläche gemeldet
    private var zones: [[Double]] = []

    private let folder: URL = {
        if let path = ProcessInfo.processInfo.environment["EASYNOTES_DATA"] { return URL(fileURLWithPath: path) }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("EasyNotes")
    }()
    private var notes: URL { folder.appendingPathComponent("notes") }
    private var state: URL { folder.appendingPathComponent("state.json") }

    // MARK: Start & Ende

    func applicationDidFinishLaunching(_ n: Notification) {
        try? FileManager.default.createDirectory(at: notes, withIntermediateDirectories: true)

        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "easynotes")
        config.writingToolsBehavior = .none   // kein Siri-Knopf über dem Text
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 680),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "EasyNotes"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.backgroundColor = .windowBackgroundColor
        window.minSize = NSSize(width: 420, height: 300)
        window.delegate = self
        window.contentView = web
        keepOnlyButtons()
        window.center()
        window.setFrameAutosaveName("EasyNotes")

        buildMenu()
        watchEvents()
        loadPage()
        show()
    }

    /// Von der Titelleiste bleiben nur die drei Knöpfe. Über die ganze Breite würde sie Klicks auf die Tabs schlucken.
    /// Verschoben wird das Fenster über die obere Leiste, siehe `dragWindow`.
    private func keepOnlyButtons() {
        let all = buttons
        guard all.count == 3, let bar = all[0].superview?.superview else { return }
        spacing = all[1].frame.minX - all[0].frame.minX
        for v in all + [bar] {
            v.postsFrameChangedNotifications = true
            NotificationCenter.default.addObserver(self, selector: #selector(placeButtons), name: NSView.frameDidChangeNotification, object: v)
        }
        placeButtons()
    }
    private var spacing: CGFloat = 0
    private var buttons: [NSButton] { [.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) } }
    /// Knöpfe mittig in die 40 px hohe Leiste. macOS stellt bei Größenänderungen seine Maße wieder her, deshalb wird nachgezogen.
    @objc private func placeButtons() {
        guard !fullScreen, let bar = buttons.first?.superview?.superview, let frame = bar.superview else { return }
        let area = NSRect(x: 0, y: frame.bounds.height - 40, width: 76, height: 40)
        if bar.frame != area { bar.frame = area }
        for (i, b) in buttons.enumerated() {
            let at = NSPoint(x: 13 + CGFloat(i) * spacing, y: (40 - b.frame.height) / 2)
            if b.frame.origin != at { b.setFrameOrigin(at) }
        }
    }
    func windowDidResize(_ n: Notification) { placeButtons() }
    private var fullScreen = false {
        didSet { web.callAsyncJavaScript("window.easynotes?.full(f)", arguments: ["f": fullScreen], in: nil, in: .page) { _ in } }
    }
    func windowWillEnterFullScreen(_ n: Notification) { fullScreen = true }
    func windowDidFailToEnterFullScreen(_ w: NSWindow) { fullScreen = false; placeButtons() }
    func windowDidExitFullScreen(_ n: Notification) { fullScreen = false; placeButtons() }

    private func loadPage() {
        let dir = Bundle.main.resourceURL!.appendingPathComponent("web")
        web.loadFileURL(dir.appendingPathComponent("index.html"), allowingReadAccessTo: dir)
    }

    private func show() {
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { window.isMiniaturized ? window.deminiaturize(nil) : show() }
        return true
    }

    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        var done = false
        let finish = { if !done { done = true; app.reply(toApplicationShouldTerminate: true) } }
        web.callAsyncJavaScript("await window.easynotes?.flush()", in: nil, in: .page) { _ in finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: finish)
        return .terminateLater
    }

    // MARK: Tastatur & Maus

    /// Strg funktioniert genauso wie Cmd (nur für diese Buchstaben).
    private func watchEvents() {
        NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown]) { [weak self] e in
            if e.type == .leftMouseDown { return self?.dragWindow(e) == true ? nil : e }
            let mods = e.modifierFlags.intersection(.deviceIndependentFlagsMask)
            guard mods.contains(.control), !mods.contains(.command), !mods.contains(.option) else { return e }
            if e.keyCode == 48 {   // Strg+Tab wechselt den Block, egal wo der Cursor steht
                self?.command(mods.contains(.shift) ? "prevPad" : "nextPad")
                return nil
            }
            guard let key = e.charactersIgnoringModifiers, key.count == 1,
                  (mods.contains(.shift) ? "nwzvsh" : "wnbiuzycvxa").contains(key.lowercased()) else { return e }
            var flags = e.modifierFlags
            flags.remove(.control)
            flags.insert(.command)
            return NSEvent.keyEvent(with: .keyDown, location: e.locationInWindow, modifierFlags: flags,
                                    timestamp: e.timestamp, windowNumber: e.windowNumber, context: nil,
                                    characters: key, charactersIgnoringModifiers: key,
                                    isARepeat: e.isARepeat, keyCode: e.keyCode) ?? e
        }
    }

    /// Freie Stellen der oberen Leiste (40 px): ziehen verschiebt das Fenster, Doppelklick zoomt.
    private func dragWindow(_ e: NSEvent) -> Bool {
        guard e.window === window, !window.styleMask.contains(.fullScreen) else { return false }
        let p = web.convert(e.locationInWindow, from: nil)
        let fromTop = web.isFlipped ? p.y : web.bounds.height - p.y
        // die obersten 4 px gehören dem Ändern der Fenstergröße
        guard fromTop > 4, fromTop < 40, zones.contains(where: { $0.count == 2 && p.x >= $0[0] && p.x <= $0[1] }) else { return false }
        if e.clickCount == 2 { window.performZoom(nil) } else { window.performDrag(with: e) }
        return true
    }

    // MARK: Nachrichten aus der Oberfläche

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let m = message.body as? [String: Any], let op = m["op"] as? String
        else { return replyHandler(nil, "Ungültige Nachricht") }
        do {
            switch op {
            case "load":
                let files = try FileManager.default.contentsOfDirectory(at: notes, includingPropertiesForKeys: nil)
                let all = files.filter { $0.pathExtension == "json" }.compactMap { try? String(contentsOf: $0, encoding: .utf8) }
                replyHandler(["notes": all, "state": (try? String(contentsOf: state, encoding: .utf8)) ?? "", "full": fullScreen], nil)
            case "save":
                try write(m["json"], to: try file(m["id"]))
                replyHandler(true, nil)
            case "state":
                try write(m["json"], to: state)
                replyHandler(true, nil)
            case "trash":
                let f = try file(m["id"])
                if FileManager.default.fileExists(atPath: f.path) { try FileManager.default.trashItem(at: f, resultingItemURL: nil) }
                replyHandler(true, nil)
            case "zones":
                zones = m["zones"] as? [[Double]] ?? []
                replyHandler(true, nil)
            case "close":
                window.close()
                replyHandler(true, nil)
            default:
                replyHandler(nil, "Unbekannt: \(op)")
            }
        } catch { replyHandler(nil, error.localizedDescription) }
    }

    /// Nur echte UUIDs werden zu Dateinamen.
    private func file(_ id: Any?) throws -> URL {
        guard let s = id as? String, let uuid = UUID(uuidString: s) else { throw CocoaError(.fileNoSuchFile) }
        return notes.appendingPathComponent(uuid.uuidString.lowercased() + ".json")
    }

    private func write(_ json: Any?, to url: URL) throws {
        guard let s = json as? String else { throw CocoaError(.fileWriteUnknown) }
        try s.write(to: url, atomically: true, encoding: .utf8)
    }

    // MARK: WebView

    /// Die App zeigt nur ihre eigene Seite, nie etwas aus dem Netz.
    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let own = Bundle.main.resourceURL!.appendingPathComponent("web/index.html").standardizedFileURL.path
        let url = action.request.url
        decisionHandler(url?.isFileURL == true && url?.standardizedFileURL.path == own ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { loadPage() }

    // MARK: Menü

    @objc private func run(_ item: NSMenuItem) {
        guard let cmd = item.representedObject as? String else { return }
        if !window.isVisible {
            return show()   // ein leerer Zettel wartet schon
        }
        command(cmd)
    }

    private func command(_ cmd: String) {
        web.callAsyncJavaScript("window.easynotes.cmd(c)", arguments: ["c": cmd], in: nil, in: .page) { _ in }
    }

    private func buildMenu() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let m = NSMenu(title: title)
            items.forEach(m.addItem)
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            top.submenu = m
            bar.addItem(top)
        }
        func js(_ title: String, _ cmd: String, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: #selector(run(_:)), keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.representedObject = cmd
            i.target = self
            return i
        }
        func sys(_ title: String, _ sel: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = .command, to target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }
        let line = NSMenuItem.separator

        menu("EasyNotes", [
            sys("Über EasyNotes", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), line(),
            sys("EasyNotes ausblenden", #selector(NSApplication.hide(_:)), "h"),
            sys("Andere ausblenden", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), line(),
            sys("EasyNotes beenden", #selector(NSApplication.terminate(_:)), "q")])
        menu("Ablage", [
            js("Neuer Zettel", "newZettel", "n"),
            js("Neuer Block", "newPad", "n", [.command, .shift]), line(),
            js("Zettel schließen", "closePane", "w"),
            js("Block schließen", "closePad", "w", [.command, .shift])])
        menu("Bearbeiten", [
            js("Widerrufen", "undo", "z"),
            js("Wiederholen", "redo", "z", [.command, .shift]), line(),
            sys("Ausschneiden", #selector(NSText.cut(_:)), "x", to: web),
            sys("Kopieren", #selector(NSText.copy(_:)), "c", to: web),
            sys("Einsetzen", #selector(NSText.paste(_:)), "v", to: web),
            sys("Alles auswählen", #selector(NSText.selectAll(_:)), "a", to: web)])
        menu("Format", [
            js("Fett", "bold", "b"),
            js("Kursiv", "italic", "i"),
            js("Unterstrichen", "underline", "u"),
            js("Durchgestrichen", "strikeThrough", "s", [.command, .shift]),
            js("Markieren", "mark", "h", [.command, .shift]), line(),
            js("Text", "text", "0", [.command, .option]),
            js("To-Do-Liste", "todo", "4", [.command, .option]),
            js("Stichpunkte", "bullet", "5", [.command, .option]),
            js("Aufzählung", "number", "6", [.command, .option]),
            js("Hervorhebung", "callout", "7", [.command, .option])])
        menu("Darstellung", [
            js("Seitenleiste ein-/ausblenden", "sidebar", "s", [.command, .option]), line(),
            js("Nächster Block", "nextPad", ""),
            js("Voriger Block", "prevPad", ""), line(),
            sys("Vollbild", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        menu("Fenster", [
            sys("Im Dock ablegen", #selector(NSWindow.performMiniaturize(_:)), "m"),
            sys("Zoomen", #selector(NSWindow.performZoom(_:)), "")])
        NSApp.mainMenu = bar
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
