import XCTest

@MainActor private var labLines: [String] = []
private let labFile = "/tmp/infinitary-capture-lab.txt"

/// The cards-capture part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// The captain's ask (INF-17658): "is the card body content able to make use of camera and microphone? (i want them to be
    /// able to do so" and "similar to how a browser exposes those to a normal website, following web standard".
    /// Data: the disposable home's capture cards, whose code is standard web code that a website and the desktop's card
    /// run unchanged (tests/helpers/phoneCapture.ts), over WebKit's own stand-in camera and microphone, since a simulator has
    /// no camera and hears the microphone of the computer it runs on. A real camera or microphone, a phone call that
    /// arrives and the device's lock are left to a person with a device.
    /// Completion: nothing opens before Allow and iOS's own question; the card draws the pictures and records the sound; the
    /// row's menu changes the camera and the capture goes on; Stop, the page behind the app, another tab, a sheet and a
    /// revised card each end it, and nothing but a press starts it again; a call takes the microphone and leaves the camera;
    /// what a card heard leaves only from a press, and words typed on the keyboard or pasted are one; and a card's own Play plays;
    /// and a card that asks as it loads, beside the shown one or in front, draws its row.
    func testCaptureJourney() async throws {
        app.resetAuthorizationStatus(for: .camera)
        app.resetAuthorizationStatus(for: .microphone)
        app.launchEnvironment["INFINITARY_TEST_CAPTURE_DEVICES"] = "1"
        app.launchEnvironment["INFINITARY_TEST_CALL_SPEECH"] = "tone"
        app.launchEnvironment["INFINITARY_TEST_CARD_ROW_PROBE"] = "1"
        try await launchJoined()
        let cards = try await home("capture-cards")
        let game = try XCTUnwrap(cards["game"] as? String)
        showCard(game)
        captureSays("ready: yes")

        // Refused, the card hears a website's own error; Allow opens nothing until iOS has its answer too.
        captureStart()
        try await appearances("capture-asks", showing: app.buttons["capture-allow"])
        tapOnPhone(app.buttons["capture-not-now"])
        captureSays("start: NotAllowedError")
        XCTAssertTrue(app.buttons["capture-allow"].waitForAbsence(timeout: 10), app.debugDescription)
        // Not now stands until the card is opened again.
        showCard(try XCTUnwrap(cards["player"] as? String))
        showCard(game)
        captureStart()
        tapOnPhone(app.buttons["capture-allow"])
        for _ in ["camera", "microphone"] {
            let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow"].firstMatch
            XCTAssertTrue(allow.waitForPresence(timeout: 20), "iOS asks once for each device: \(app.debugDescription)")
            tapOnPhone(allow, repeatDiscarded: false)
        }
        captureOn("Camera and microphone on")
        for fact in ["start: audio live, video live", "camera permission: granted", "canvas: drawn", "sound starts: running", "recorder: recorded", "devices: audioinput named, videoinput named", "checks: done"] {
            captureSays(fact)
        }
        try await appearances("capture-on", showing: app.buttons["capture-stop-button"])

        // Out of sight the row's place is taken by the chip. An iPad shows this card whole, so its row never leaves.
        app.scrollViews["card-scroll"].swipeUp()
        let chip = app.descendants(matching: .any).matching(identifier: "capture-chip").firstMatch
        if UIDevice.current.userInterfaceIdiom == .phone { XCTAssertTrue(chip.waitForPresence(timeout: 10), app.debugDescription) }
        picture("capture-chip")
        app.scrollViews["card-scroll"].swipeDown()

        // The row's menu stands over the card and ends nothing, and another camera takes the first one's place.
        let camera = app.buttons["capture-pick-camera"]
        let first = try XCTUnwrap(camera.value as? String)
        tapOnPhone(camera)
        let other = app.buttons["Mock video device 2"].firstMatch
        XCTAssertTrue(other.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertNotEqual(first, other.label, "The menu picks a camera that is not on")
        tapOnPhone(other)
        let changed = NSPredicate { _, _ in camera.exists && camera.value as? String == "Mock video device 2" }
        XCTAssertEqual(waitForPhonePredicate(changed, object: nil, timeout: 10), .completed, "The other camera never came on: \(app.debugDescription)")
        captureOn("Camera and microphone on")
        tapOnPhone(app.buttons["capture-stop-button"])
        captureIsOver()

        // Allowed once by iOS, the card still asks each time; another tab, a sheet, the app left and a revision each end it.
        captureAgain()
        // The bars that return push the row down with them: held in place, its words went under the card's head.
        chromeBackOnPhone(in: app)
        captureOn("Camera and microphone on")
        tab("Tasks")
        tab("Home")
        captureIsOver()
        captureAgain()
        chromeBackOnPhone(in: app)
        tapOnPhone(app.buttons["phone-settings"])
        XCTAssertTrue(app.buttons["close-phone-settings"].waitForPresence(timeout: 10), app.debugDescription)
        closeComputerDetails()
        captureIsOver()
        captureAgain()
        XCUIDevice.shared.press(.home)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in self.app.state != .runningForeground }, object: nil, timeout: 10), .completed)
        app.activate()
        captureIsOver()
        captureAgain()
        _ = try await home("capture-revise-card")
        XCTAssertTrue(app.webViews.staticTexts["Second round."].firstMatch.waitForPresence(timeout: 15), app.debugDescription)
        captureIsOver(told: false)

        // A call has the microphone while it lasts, and only a press gives it back.
        captureAgain()
        _ = try await home("call-voice-picked")
        chromeBackOnPhone(in: app)
        tapOnPhone(app.buttons["call-start"])
        captureOn("Camera on. Microphone off: your call has it")
        picture("capture-call")
        tapOnPhone(app.buttons["call-end"])
        captureOn("Camera on. Microphone off")
        tapOnPhone(app.buttons["capture-microphone"])
        captureOn("Camera and microphone on")
        tapOnPhone(app.buttons["capture-stop-button"])

        // The card's own code sends nothing it heard; a press on its button does.
        showCard(try XCTUnwrap(cards["sender"] as? String))
        capturePress("Start listening")
        tapOnPhone(app.buttons["capture-allow"])
        captureSays("alone refused")
        var calls = try await home("capture-cards", method: "GET")["calls"] as? [Any]
        XCTAssertEqual(calls?.count, 0, "What the card heard left with no press")
        // A tap stands for five seconds, so words typed after them are kept only as presses of their own.
        let tune = app.webViews.textFields["Name the tune"].firstMatch
        reveal(tune)
        focusForPhoneTyping(tune, in: app)
        try await staysTrue(6, "The computer kept words nobody typed") { try await captureTune().isEmpty }
        tune.typeText("tide")
        var kept = try await readPhoneUntil(10, interval: 0.5, read: captureTune) { $0 == "tide" }
        XCTAssertEqual(kept, "tide", "The computer keeps what was typed")
        // A menu's Paste, like the keyboard's dictation, writes with no key and no finger on the page.
        UIPasteboard.general.string = "wave"
        // WebKit opens its menu for a press held past the word; one held on the word, or a tap, opens none.
        tune.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.2)
        let paste = app.menuItems["Paste"]
        XCTAssertTrue(paste.waitForPresence(timeout: 10), app.debugDescription)
        try await staysTrue(6, "The computer kept a paste nobody pressed") { try await !captureTune().contains("wave") }
        tapOnPhone(paste)
        kept = try await readPhoneUntil(10, interval: 0.5, read: captureTune) { $0.contains("wave") }
        XCTAssertTrue(kept.contains("wave"), "The computer keeps what was pasted, not only \(kept)")
        try await dismissKeyboardForProbe()
        tapOnPhone(app.buttons["capture-stop-button"])

        showCard(try XCTUnwrap(cards["player"] as? String))
        captureSays("sound before a press: held")
        captureSays("sound in a frame it makes: held")
        capturePress("Play the clip")
        captureSays("sound: running")
        captureSays("video: playing")

        // A card that asks as it loads: loaded beside the newest card, it draws its row as it comes to the front, and again
        // once revised there.
        showCard(try XCTUnwrap(cards["sender"] as? String))
        let added = try await home("capture-early-card")
        let early = try XCTUnwrap(added["title"] as? String)
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        let arrived = NSPredicate { _, _ in pager.exists && pager.label.hasSuffix("of 4") }
        XCTAssertEqual(waitForPhonePredicate(arrived, object: nil, timeout: 15), .completed, app.debugDescription)
        waitForBodiesBeside()
        showCard(early)
        XCTAssertTrue(app.buttons["capture-allow"].waitForPresence(timeout: 15), app.debugDescription)
        tapOnPhone(app.buttons["capture-not-now"])
        captureSays("early: NotAllowedError")
        // Not now stands for a revision too, until the card is opened again.
        showCard(try XCTUnwrap(cards["player"] as? String))
        showCard(early)
        _ = try await home("capture-early-card")
        captureSays("early: waiting")
        tapOnPhone(app.buttons["capture-allow"])
        captureSays("early: opened")
        tapOnPhone(app.buttons["capture-stop-button"])

        showCard(try XCTUnwrap(cards["sender"] as? String))
        capturePress("Send what it heard")
        XCTAssertTrue(cardHeading(try XCTUnwrap(cards["sender"] as? String)).waitForAbsence(timeout: 15), app.debugDescription)
        calls = try await home("capture-cards", method: "GET")["calls"] as? [Any]
        XCTAssertEqual(calls?.count, 1, "The press sends the card's choice")
    }

    // MARK: the live walk, on this temporary branch alone

    func testCardCapture() async throws {
        labLines = []
        addTeardownBlock { @MainActor [self] in
            let kept = XCTAttachment(string: labLines.joined(separator: "\n"))
            kept.name = "transcript"; kept.lifetime = .keepAlways; add(kept)
        }
        try? FileManager.default.removeItem(atPath: labFile)
        app.resetAuthorizationStatus(for: .camera)
        app.resetAuthorizationStatus(for: .microphone)
        app.launchEnvironment["INFINITARY_TEST_CAPTURE_DEVICES"] = "1"
        app.launchEnvironment["INFINITARY_TEST_CALL_SPEECH"] = "tone"
        app.launchEnvironment["INFINITARY_TEST_CARD_ROW_PROBE"] = "1"
        try await launchJoined()

        labStep("A card that asks as it loads is the first card shown: the app is opened on it, and nobody presses")
        let alone = try await home("lab-first")
        let first = try XCTUnwrap(alone["title"] as? String)
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 20), app.debugDescription)
        app.terminate(); try await launchPhoneApp(app)
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 30), app.debugDescription)
        labAsks()
        try await Task.sleep(for: .seconds(6))
        labLook("six seconds later")
        labAsks(); captureSays("early: waiting")
        picture("lab-first-asks")

        labStep("Not now")
        tapOnPhone(app.buttons["capture-not-now"])
        captureSays("early: NotAllowedError")
        XCTAssertTrue(app.buttons["capture-allow"].waitForAbsence(timeout: 10), app.debugDescription)
        labLook()
        picture("lab-first-not-now")

        labStep("Open the app on the card again: it asks again. Press Allow, and iOS asks once")
        app.terminate(); try await launchPhoneApp(app)
        XCTAssertTrue(cardHeading(first).waitForPresence(timeout: 30), app.debugDescription)
        labAsks(); labLook()
        tapOnPhone(app.buttons["capture-allow"])
        try labSystemAllow(); captureSays("early: opened")
        XCTAssertTrue(app.buttons["capture-stop-button"].waitForPresence(timeout: 20), app.debugDescription)
        labLook()
        picture("lab-first-on")
        tapOnPhone(app.buttons["capture-stop-button"])
        captureIsOver(told: false); labLook("after Stop")

        labStep("Another card that asks as it loads, loaded beside the shown one")
        let two = try await home("lab-beside")
        let game = try XCTUnwrap(two["game"] as? String), beside = try XCTUnwrap(two["beside"] as? String)
        labPager("of 3")
        showCard(game)
        waitForShownBodyRevealed(); waitForBodiesBeside()
        labLook("the bodies beside have drawn")
        XCTAssertFalse(app.buttons["capture-allow"].exists, "A card out of sight drew its row")
        picture("lab-beside-out-of-sight")

        labStep("Swipe to it: its row comes with it")
        try labSwipe(from: game, to: beside)
        labAsks(); captureSays("early: waiting"); labLook()
        picture("lab-beside-swiped-to")
        try await Task.sleep(for: .seconds(6))
        labAsks(); captureSays("early: waiting"); labLook("six seconds later, no press")
        tapOnPhone(app.buttons["capture-allow"])
        captureSays("early: opened"); labLook("after Allow")
        picture("lab-beside-on")
        tapOnPhone(app.buttons["capture-stop-button"])
        captureIsOver(told: false)

        labStep("The unchanged standard web file: ask, Not now, ask again without opening it again")
        showCard(game); captureSays("ready: yes")
        captureStart(); labLook()
        tapOnPhone(app.buttons["capture-not-now"])
        captureSays("start: NotAllowedError")
        capturePress("Start camera and microphone")
        try await Task.sleep(for: .seconds(2))
        XCTAssertFalse(app.buttons["capture-allow"].exists, "Not now stands until the card is opened again")
        labLook("asked again")

        labStep("Open it again and press Allow")
        showCard(first); showCard(game)
        captureStart()
        tapOnPhone(app.buttons["capture-allow"])
        try labSystemAllow(); captureOn("Camera and microphone on")
        for fact in ["start: audio live, video live", "camera permission: granted", "canvas: drawn", "web audio: heard", "impossible: OverconstrainedError", "recorder: recorded", "checks: done"] { captureSays(fact) }
        labLook()
        picture("lab-same-file-on")
        tapOnPhone(app.buttons["capture-stop-button"])
        captureIsOver(); labLook("after Stop")

        labStep("The app's own page asks, past the card's frame and the bridge, with nothing allowed")
        try await labPageAsks(); labLook()

        labStep("A card whose code forges messages, a press and a blank frame, and asks five times as it loads")
        let trial = try await home("lab-escape")
        let escape = try XCTUnwrap(trial["title"] as? String)
        showCard(escape)
        labAsks(); captureSays("five asks: waiting")
        XCTAssertFalse(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'OPENED'")).firstMatch.exists)
        labLook()
        picture("lab-escape-asks")
        tapOnPhone(app.buttons["capture-not-now"])
        captureSays("five asks: NotAllowedError NotAllowedError NotAllowedError NotAllowedError NotAllowedError")
        labLook("after Not now")

        labStep("Open it again, press its button and Allow: the blank frame is still refused while the card captures")
        showCard(game); showCard(escape)
        capturePress("Open the camera")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'camera and microphone'")).firstMatch.waitForPresence(timeout: 15), app.debugDescription)
        labAsks(); tapOnPhone(app.buttons["capture-allow"])
        captureOn("Camera and microphone on")
        captureSays("camera: audio live, video live"); captureSays("blank frame while on:")
        XCTAssertFalse(app.webViews.staticTexts.matching(NSPredicate(format: "label MATCHES '(?s).*blank frame[^\\\\n]*OPENED.*'")).firstMatch.exists)
        labLook()
        tapOnPhone(app.buttons["capture-stop-button"])
        captureIsOver(told: false)

        labStep("The same card as a past card")
        _ = try await home("lab-close")
        XCTAssertTrue(cardHeading(escape).waitForAbsence(timeout: 20), app.debugDescription)
        _ = try await home("lab-past")
        XCTAssertTrue(app.staticTexts["Past"].waitForPresence(timeout: 20), app.debugDescription)
        captureSays("five asks: NotAllowedError NotAllowedError NotAllowedError NotAllowedError NotAllowedError")
        XCTAssertFalse(app.buttons["capture-allow"].exists)
        labLook()
        picture("lab-past")
        tapOnPhone(app.buttons["put-aside-card"])

        labStep("A panel that asks as it draws")
        _ = try await home("panel-seed")
        tab("Panels", repeatDiscarded: false)
        let answer = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'camera: ' AND label != 'camera: asking'")).firstMatch
        XCTAssertTrue(answer.waitForPresence(timeout: 60), app.debugDescription)
        labLines.append("  panel says: \(answer.label)")
        XCTAssertFalse(answer.label.contains("OPENED"))
        XCTAssertFalse(app.buttons["capture-allow"].exists)
        labLook()
        picture("lab-panel")
        labStep("The walk ended")
    }

    private func labStep(_ words: String) {
        labLines.append("\n## \(Date().formatted(date: .omitted, time: .standard)) \(words)")
    }

    /// The row as it stands and what the shown card's code drew.
    private func labLook(_ when: String = "") {
        if !when.isEmpty { labLines.append("  -- \(when)") }
        guard let shot = try? app.snapshot() else { labLines.append("  the screen could not be read"); return }
        var row: [String] = [], said: [String] = [], title: [String] = []
        func read(_ each: any XCUIElementSnapshot, inPage: Bool) {
            let page = inPage || each.elementType == .webView
            if each.identifier.hasPrefix("capture-") { row.append("\(each.identifier) | \(each.label) | \(each.value as? String ?? "")") }
            if each.identifier == "card-title" { title.append(each.label) }
            if page, each.elementType == .staticText, each.label.contains(": ") { said.append(each.label) }
            for child in each.children { read(child, inPage: page) }
        }
        read(shot, inPage: false)
        labLines.append("  card: \(title.joined(separator: " / "))")
        labLines.append("  row: \(row.isEmpty ? "nothing shown" : row.joined(separator: "; "))")
        for words in said { for line in words.split(separator: "\n") { labLines.append("  card says: \(line)") } }
    }

    private func labAsks() {
        XCTAssertTrue(app.buttons["capture-allow"].waitForPresence(timeout: 20), "No row asks: \(app.debugDescription)")
        XCTAssertFalse(app.buttons["capture-stop-button"].exists, "Something is on before Allow")
    }

    private func labSystemAllow() throws {
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow"].firstMatch
        XCTAssertTrue(allow.waitForPresence(timeout: 20), "iOS asks once for each device: \(app.debugDescription)")
        tapOnPhone(allow, repeatDiscarded: false)
        labLines.append("  iOS asked, and Allow was pressed")
    }

    private func labPager(_ end: String) {
        let pager = app.descendants(matching: .any).matching(identifier: "card-pager").firstMatch
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in pager.exists && pager.label.hasSuffix(end) }, object: nil, timeout: 20), .completed, app.debugDescription)
    }

    private func labSwipe(from game: String, to beside: String) throws {
        let titles = app.staticTexts.matching(identifier: "card-title")
        let shown = { titles.count == 1 ? titles.firstMatch.label : "" }
        for left in [true, false] {
            let heading = cardHeading(game)
            if left { swipeRowLeft(from: heading) } else {
                heading.coordinate(withNormalizedOffset: CGVector(dx: 0.30, dy: 0.5))
                    .press(forDuration: 0.05, thenDragTo: heading.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)),
                           withVelocity: .fast, thenHoldForDuration: 1.2)
            }
            _ = waitForPhonePredicate(NSPredicate { _, _ in !["", game].contains(shown()) }, object: nil, timeout: 10)
            labLines.append("  swiped \(left ? "left" : "right"): \(shown())")
            if shown() == beside { return }
            showCard(game); waitForBodiesBeside()
        }
        XCTFail("No swipe brought \(beside): \(app.debugDescription)")
    }

    private func labPageAsks() async throws {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("lab.main" as CFString), nil, nil, true)
        var answers = ""
        for _ in 0..<20 {
            try await Task.sleep(for: .milliseconds(500))
            answers = (try? String(contentsOfFile: labFile, encoding: .utf8)) ?? ""
            if answers.contains("asks") { break }
        }
        try await Task.sleep(for: .seconds(1))
        answers = (try? String(contentsOfFile: labFile, encoding: .utf8)) ?? ""
        try? FileManager.default.removeItem(atPath: labFile)
        for line in answers.split(separator: "\n") { labLines.append("  \(line)") }
        XCTAssertTrue(answers.contains("NotAllowedError"), "The app's page gave no answer: \(answers)")
        XCTAssertFalse(answers.contains("OPENED"), answers)
    }

    /// What the computer has kept of the sender card's field.
    private func captureTune() async throws -> String {
        try await home("capture-cards", method: "GET")["tune"] as? String ?? ""
    }

    /// Words the shown card's own code drew, which one text of many lines holds.
    private func captureSays(_ words: String) {
        let said = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        XCTAssertTrue(said.waitForPresence(timeout: 30), "The card never said \(words): \(app.debugDescription)")
    }

    private func capturePress(_ name: String) {
        let button = app.webViews.buttons[name].firstMatch
        XCTAssertTrue(button.waitForPresence(timeout: 15), app.debugDescription)
        reveal(button); tapOnPhone(button)
    }

    private func captureStart() {
        capturePress("Start camera and microphone")
        XCTAssertTrue(app.staticTexts["This card asks to use your camera and microphone"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(app.buttons["capture-stop-button"].exists, "Nothing is on before Allow")
    }

    private func captureAgain() {
        captureStart()
        tapOnPhone(app.buttons["capture-allow"])
        captureOn("Camera and microphone on")
    }

    private func captureOn(_ words: String) {
        let said = app.staticTexts[words]
        XCTAssertTrue(said.waitForPresence(timeout: 20), "The row never said \(words): \(app.debugDescription)")
        // Drawn under the card's head, the words still read as present.
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in said.isHittable }, object: nil, timeout: 10), .completed,
                       "The row's words are out of sight: \(app.debugDescription)")
    }

    private func captureIsOver(told: Bool = true) {
        XCTAssertTrue(app.buttons["capture-stop-button"].waitForAbsence(timeout: 10), "The row still says it is on: \(app.debugDescription)")
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "capture-chip").firstMatch.exists, app.debugDescription)
        if told { captureSays("video ended") }
    }
}
