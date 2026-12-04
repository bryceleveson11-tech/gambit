import Cocoa
import WebKit

private let appDirectory = "/Users/bryce/gambit"
private let appURL = URL(string: "http://127.0.0.1:4174")!
private let healthURL = URL(string: "http://127.0.0.1:4174/api/health")!
private let migrationDefaultsKey = "gambit.migratedChromeStorage.v1"

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var serverProcess: Process?
    private var serverLogHandle: FileHandle?
    private var startedServer = false
    private var loadedApp = false
    private var usedMigrationScript = false
    private let defaults = UserDefaults.standard

    private var supportDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("Gambit", isDirectory: true)
    }

    private var migrationFile: URL {
        supportDirectory.appendingPathComponent("localStorage-migration.json")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        buildMenus()

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true

        if !defaults.bool(forKey: migrationDefaultsKey), let script = migrationScript() {
            configuration.userContentController.addUserScript(script)
            usedMigrationScript = true
        }
        configuration.userContentController.add(self, name: "gambitDownload")

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = false
        webView.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1440, height: 1000),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Gambit"
        window.minSize = NSSize(width: 1000, height: 700)
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.09, blue: 0.06, alpha: 1)
        window.contentView = webView
        window.isReleasedWhenClosed = false
        window.delegate = self
        if !window.setFrameUsingName("GambitMainWindow") {
            window.center()
        }
        window.setFrameAutosaveName("GambitMainWindow")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
        NSApp.activate(ignoringOtherApps: true)

        showLoading()
        startOrWaitForServer()

        // Some windows are already open when a new app is launched. Re-assert
        // focus once the first frame is on screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            NSApp.activate(ignoringOtherApps: true)
            self.window.makeKeyAndOrderFront(nil)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        NSApp.activate(ignoringOtherApps: true)
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if startedServer {
            serverProcess?.terminate()
        }
        try? serverLogHandle?.close()
    }

    // MARK: - Server

    private func startOrWaitForServer() {
        checkServer { [weak self] running in
            guard let self else { return }
            if running {
                self.loadApp()
            } else {
                self.startServer()
            }
        }
    }

    private func checkServer(completion: @escaping (Bool) -> Void) {
        var request = URLRequest(url: healthURL)
        request.timeoutInterval = 1.0
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { _, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async { completion(ok) }
        }.resume()
    }

    private func startServer() {
        let candidates = ["/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node"]
        guard let node = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            showFailure("Node.js was not found. Install Node.js or run server.mjs manually.")
            return
        }

        do {
            try FileManager.default.createDirectory(at: supportDirectory, withIntermediateDirectories: true)
            let logURL = supportDirectory.appendingPathComponent("server.log")
            if !FileManager.default.fileExists(atPath: logURL.path) {
                FileManager.default.createFile(atPath: logURL.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: logURL)
            handle.seekToEndOfFile()
            serverLogHandle = handle

            let process = Process()
            process.executableURL = URL(fileURLWithPath: node)
            process.currentDirectoryURL = URL(fileURLWithPath: appDirectory)
            process.arguments = ["server.mjs"]
            process.standardOutput = handle
            process.standardError = handle
            process.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    self?.serverLogHandle = nil
                }
            }
            try process.run()
            serverProcess = process
            startedServer = true
            pollForServer(attempt: 0)
        } catch {
            showFailure("Could not start the local server: \(error.localizedDescription)")
        }
    }

    private func pollForServer(attempt: Int) {
        checkServer { [weak self] running in
            guard let self else { return }
            if running {
                self.loadApp()
            } else if attempt < 160 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    self.pollForServer(attempt: attempt + 1)
                }
            } else {
                self.showFailure("The local server did not start. See \(self.supportDirectory.appendingPathComponent("server.log").path).")
            }
        }
    }

    // MARK: - Loading

    private func loadApp() {
        guard !loadedApp else { return }
        loadedApp = true
        if usedMigrationScript {
            defaults.set(true, forKey: migrationDefaultsKey)
        }
        webView.load(URLRequest(url: appURL))
        window.makeFirstResponder(webView)
    }

    private func showLoading() {
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          :root { color-scheme: dark; }
          html,body { height:100%; margin:0; background:#11180f; color:#e9f2df; font-family:-apple-system,BlinkMacSystemFont,sans-serif; }
          body { display:grid; place-items:center; }
          .wrap { text-align:center; }
          .mark { width:64px; height:64px; margin:0 auto 18px; display:grid; place-items:center; border-radius:18px; background:#d9f0c2; color:#25351d; font-size:34px; font-weight:800; box-shadow:0 12px 32px rgba(0,0,0,.3); }
          h1 { margin:0; font-size:30px; letter-spacing:-.8px; }
          p { margin:8px 0 0; color:#9fb59b; font-size:13px; }
          .spinner { width:18px; height:18px; margin:22px auto 0; border:2px solid rgba(180,210,160,.25); border-top-color:#b9df94; border-radius:50%; animation:spin .8s linear infinite; }
          @keyframes spin { to { transform:rotate(360deg); } }
        </style></head><body><div class="wrap"><div class="mark">♞</div><h1>Gambit</h1><p>Starting your local chess room…</p><div class="spinner"></div></div></body></html>
        """
        webView.loadHTMLString(html, baseURL: appURL)
    }

    private func showFailure(_ message: String) {
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><style>
          html,body { height:100%; margin:0; background:#11180f; color:#e9f2df; font-family:-apple-system,BlinkMacSystemFont,sans-serif; }
          body { display:grid; place-items:center; padding:24px; box-sizing:border-box; }
          .box { max-width:620px; background:#1b2618; border:1px solid #34452d; border-radius:16px; padding:28px; }
          h1 { margin:0 0 10px; font-size:24px; }
          p { color:#b9c8b2; line-height:1.55; font-size:14px; }
          code { color:#d9f0c2; font-family:ui-monospace,monospace; font-size:12px; word-break:break-all; }
        </style></head><body><div class="box"><h1>Gambit could not start</h1><p>\(escaped)</p><p>Quit and reopen the app after fixing the server.</p></div></body></html>
        """
        webView.loadHTMLString(html, baseURL: appURL)
    }

    // MARK: - Migration

    private func migrationScript() -> WKUserScript? {
        guard let data = try? Data(contentsOf: migrationFile),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              !object.isEmpty,
              let jsonData = try? JSONSerialization.data(withJSONObject: object),
              var json = String(data: jsonData, encoding: .utf8) else {
            return nil
        }
        json = json
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        let source = """
        (function () {
          try {
            var data = \(json);
            for (var key in data) {
              if (Object.prototype.hasOwnProperty.call(data, key) && !localStorage.getItem(key)) {
                localStorage.setItem(key, data[key]);
              }
            }
          } catch (error) {}
        })();
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    // MARK: - Menus

    private func buildMenus() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Gambit", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Gambit", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Gambit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        let reload = viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        viewItem.submenu = viewMenu

        let windowItem = NSMenuItem()
        mainMenu.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func reloadPage() {
        webView.reload()
    }

    // MARK: - Web navigation

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let host = url.host ?? ""
        if url.scheme == "http" || url.scheme == "https" {
            if host != "127.0.0.1" && host != "localhost" {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        window.makeFirstResponder(webView)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // MARK: - Photo downloads

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "gambitDownload",
              let body = message.body as? [String: Any],
              let dataUrl = body["dataUrl"] as? String,
              let filename = body["filename"] as? String,
              let data = decodeDataUrl(dataUrl) else {
            sendDownloadResult(ok: false, filename: "gambit-photo.jpg", canceled: false, error: "The photo data could not be read.")
            return
        }
        let safeName = (filename as NSString).lastPathComponent
        let panel = NSSavePanel()
        panel.nameFieldStringValue = safeName.isEmpty ? "gambit-photo.jpg" : safeName
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self else { return }
            guard response == .OK, let url = panel.url else {
                self.sendDownloadResult(ok: false, filename: safeName, canceled: true)
                return
            }
            do {
                try data.write(to: url, options: .atomic)
                self.sendDownloadResult(ok: true, filename: url.lastPathComponent, canceled: false)
            } catch {
                self.sendDownloadResult(ok: false, filename: safeName, canceled: false, error: error.localizedDescription)
            }
        }
    }

    private func decodeDataUrl(_ dataUrl: String) -> Data? {
        guard let comma = dataUrl.firstIndex(of: ",") else { return nil }
        let header = dataUrl[..<comma].lowercased()
        guard header.contains(";base64") else { return nil }
        let value = String(dataUrl[dataUrl.index(after: comma)...])
        return Data(base64Encoded: value, options: .ignoreUnknownCharacters)
    }

    private func sendDownloadResult(ok: Bool, filename: String, canceled: Bool, error: String? = nil) {
        let payload: [String: Any] = [
            "ok": ok,
            "filename": filename,
            "canceled": canceled,
            "error": error ?? "",
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        let script = "window.dispatchEvent(new CustomEvent('gambit:download-complete', { detail: \(json) }));"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }
}

@main
struct GambitApp {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}
