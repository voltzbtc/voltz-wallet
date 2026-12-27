import StoreKit
import StoreKitTest
import XCTest

// VoltzStoreCore against StoreKit's local test environment, with the products of VoltzStore.storekit.
// The test target compiles the core's own source, so each case drives the code the app ships.
// Delivery is never exercised here: the gateway refuses the Xcode environment.
final class VoltzStoreCoreTests: XCTestCase {
  private var configuration: URL!
  private var session: SKTestSession!
  private var core: VoltzStoreCore!

  // In capitals, because the gateway accepts only the lowercase form it issued and the core must
  // turn one into the other.
  private let reference = "6F9619FF-8B86-D011-B42D-00C04FC964FF"
  private let products = ["name_long", "name_standard", "name_five", "name_four", "name_short", "domain_year"]

  override func setUpWithError() throws {
    configuration = try XCTUnwrap(Bundle(for: VoltzStoreCoreTests.self).url(forResource: "VoltzStore", withExtension: "storekit"))
    session = try SKTestSession(contentsOf: configuration)
    session.resetToDefaultState()
    session.disableDialogs = true
    session.clearTransactions()
    core = VoltzStoreCore()
  }

  override func tearDown() {
    core.stop()
    session.clearTransactions()
    super.tearDown()
  }

  // Helpers

  // Apple's real store lists these products too, at its own prices, to any build with this bundle
  // identifier, so a listing does not prove the test session is in force. With no session in force a
  // purchase opens the real store's sign-in sheet and never answers. The iOS 26.5 runtime refuses the
  // session, in the log alone, to an app without get-task-allow in its simulator entitlements, which
  // VoltzWalletSimulator.entitlements carries. A refused session names no storefront. Every case that
  // reaches the store asks this first, and fails here rather than skip.
  private func requireStoreKitTesting() async throws {
    guard !session.storefront.isEmpty else {
      throw StoreFailure(code: "noTestSession", message: "the StoreKit test session is not in force")
    }
    let listed = try await Product.products(for: ["name_long"]).first?.price
    guard let listed, listed == (try configuredPrice("name_long")) else {
      throw StoreFailure(
        code: "notTheTestStore",
        message: "name_long lists at \(listed.map { "\($0)" } ?? "nothing"), which is not the price in VoltzStore.storekit"
      )
    }
  }

  private func configuredPrice(_ productId: String) throws -> Decimal {
    let config = try JSONSerialization.jsonObject(with: Data(contentsOf: configuration)) as? [String: Any]
    let products = try XCTUnwrap(config?["products"] as? [[String: Any]])
    let product = try XCTUnwrap(products.first { $0["productID"] as? String == productId })
    return try XCTUnwrap(Decimal(string: try XCTUnwrap(product["displayPrice"] as? String), locale: Locale(identifier: "en_US")))
  }

  // The iOS 26.5 runtime's test environment lists a purchase in Transaction.unfinished about a second
  // after it is made and drops it about a second later, though nothing finished it. The iOS 27.3
  // runtime lists it at once and keeps it. A case calls this after everything it can assert on both,
  // so only its reads of that list are skipped, and only on iOS 26.5. A case that is about the list
  // alone calls it first.
  private func requireAnUnfinishedListThatHolds() throws {
    let os = ProcessInfo.processInfo.operatingSystemVersion
    if os.majorVersion == 26, os.minorVersion == 5 {
      throw XCTSkip("Transaction.unfinished drops an unfinished purchase on the iOS 26.5 simulator runtime")
    }
  }

  private func buy(_ productId: String, _ reference: String) async -> [String: Any] {
    await withCheckedContinuation { done in
      core.buy(productId, reference: reference) { done.resume(returning: $0) }
    }
  }

  private func open() async -> [[String: Any]] {
    await withCheckedContinuation { done in
      core.openPurchases { done.resume(returning: $0) }
    }
  }

  private func finish(_ key: String) async -> Bool {
    await withCheckedContinuation { done in
      core.finish(key) { done.resume(returning: $0) }
    }
  }

  private func load(_ ids: [String]) async -> Result<[[String: Any]], StoreFailure> {
    await withCheckedContinuation { done in
      core.loadProducts(ids, resolve: { done.resume(returning: .success($0)) }, reject: { code, message in
        done.resume(returning: .failure(StoreFailure(code: code, message: message)))
      })
    }
  }

  private struct StoreFailure: Error {
    let code: String
    let message: String
  }

  private func purchase(of result: [String: Any]) throws -> [String: Any] {
    try XCTUnwrap(result["purchase"] as? [String: Any], "no purchase in \(result)")
  }

  private func keys(_ purchases: [[String: Any]]) -> [String] {
    purchases.compactMap { $0["key"] as? String }
  }

  // Waits for the first relayed update whose purchase satisfies `match`, collecting every update in
  // `seen`, whether it was queued before the wait or emitted during it.
  private func waitForUpdate(
    timeout: TimeInterval,
    seen: UpdateLog,
    match: @escaping ([String: Any]) -> Bool
  ) async -> XCTWaiter.Result {
    let arrived = expectation(description: "an update")
    arrived.assertForOverFulfill = false
    let check: ([String: Any]) -> Void = { update in
      seen.append(update)
      let purchases = update["purchases"] as? [[String: Any]] ?? []
      if purchases.contains(where: match) {
        arrived.fulfill()
      }
    }
    core.takeQueued(emitter: check).forEach(check)
    return await XCTWaiter().fulfillment(of: [arrived], timeout: timeout)
  }

  // Runs `make`, which leaves a purchase of `productId` for the store to report on its own, and answers
  // that purchase as the core's listener relayed it.
  //
  // StoreKit's test environment does not report every change. One made right after another can go
  // unreported for longer than a case may wait (docs/store-bridge.md), so the purchase is then cleared
  // and made again. Each has a reference of its own, so what is answered is the purchase its own `make`
  // left. A core that relays nothing, or relays another reference, fails here. The wait ends early
  // enough for what a case does after it to fit in the minute a case is allowed.
  private func relayed(_ productId: String, make: (_ reference: String) async throws -> Void) async throws -> [String: Any] {
    core.start()
    let seen = UpdateLog()
    let deadline = Date().addingTimeInterval(25)
    var made = 0
    repeat {
      session.clearTransactions()
      made += 1
      let reference = UUID().uuidString.lowercased()
      let isMine: ([String: Any]) -> Bool = {
        $0["productIds"] as? [String] == [productId] && $0["reference"] as? String == reference
      }
      try await make(reference)
      let waited = await waitForUpdate(timeout: 4, seen: seen, match: isMine)
      core.detach()
      if waited == .completed {
        print("VOLTZ-STORE-RECORD \(productId) relayed, purchase \(made)")
        return try XCTUnwrap(seen.all.flatMap { $0["purchases"] as? [[String: Any]] ?? [] }.first(where: isMine))
      }
    } while Date() < deadline
    throw StoreFailure(
      code: "notRelayed",
      message: "\(made) purchases of \(productId) and none relayed under its own reference; saw \(seen.all)"
    )
  }

  // Leaves a purchase of `productId` pending on a parent, and approves it.
  private func buyApprovedLater(_ productId: String, _ reference: String) async throws {
    session.askToBuyEnabled = true
    let result = await buy(productId, reference)
    XCTAssertEqual(result["status"] as? String, "pending")
    // Read once. A list read until it is empty would pass a pending purchase that was listed and left.
    let beforeApproval = await open()
    XCTAssertFalse(beforeApproval.contains { $0["reference"] as? String == reference })
    let asked = try XCTUnwrap(session.allTransactions().first { $0.pendingAskToBuyConfirmation })
    try session.approveAskToBuyTransaction(identifier: asked.identifier)
  }

  // Leaves a purchase of `productId` interrupted, and resolves what interrupted it.
  private func buyResolvedLater(_ productId: String, _ reference: String) async throws {
    session.interruptedPurchasesEnabled = true
    let result = await buy(productId, reference)
    print("VOLTZ-STORE-RECORD interrupted purchase answered \(result)")
    XCTAssertNotEqual(result["status"] as? String, "purchased")
    let interrupted = try XCTUnwrap(session.allTransactions().first { $0.productIdentifier == productId })
    try session.resolveIssueForTransaction(identifier: interrupted.identifier)
  }

  // The list of unfinished purchases follows a change a moment later, so a case that made one reads the
  // list until it says what the case expects, for up to 10 s, and asserts on the last read.
  private func open(until expected: ([[String: Any]]) -> Bool) async throws -> [[String: Any]] {
    let deadline = Date().addingTimeInterval(10)
    var found = await open()
    while !expected(found), Date() < deadline {
      try await Task.sleep(nanoseconds: 100_000_000)
      found = await open()
    }
    return found
  }

  private final class UpdateLog {
    private let lock = NSLock()
    private var items: [[String: Any]] = []
    func append(_ item: [String: Any]) {
      lock.lock()
      items.append(item)
      lock.unlock()
    }
    var all: [[String: Any]] {
      lock.lock()
      defer { lock.unlock() }
      return items
    }
  }

  private func update(_ key: String) -> [String: Any] {
    ["code": "OK", "subCode": NSNull(), "message": NSNull(), "purchases": [["key": key]]]
  }

  // Products

  func testLoadsTheSixConsumablesAndLeavesAnUnknownIdOut() async throws {
    try await requireStoreKitTesting()
    let result = await load(products + ["no_such_product"])
    let found = try result.get()
    XCTAssertEqual(Set(found.compactMap { $0["id"] as? String }), Set(products))
    for product in found {
      let price = try XCTUnwrap(product["displayPrice"] as? String)
      XCTAssertFalse(price.isEmpty)
    }
    let long = try XCTUnwrap(found.first { $0["id"] as? String == "name_long" })
    XCTAssertTrue((long["displayPrice"] as? String ?? "").contains("4.99"))
  }

  func testALoadFailureRejectsWithTheStoreKitCaseName() async throws {
    try await requireStoreKitTesting()
    guard #available(iOS 17.0, *) else { throw XCTSkip("setSimulatedError needs iOS 17") }
    try await session.setSimulatedError(.generic(.networkError(URLError(.notConnectedToInternet))), forAPI: .loadProducts)
    let result = await load(products)
    guard case .failure(let failure) = result else {
      return XCTFail("loaded despite the simulated error: \(result)")
    }
    // The iOS 26.5 runtime throws the simulated error as it is, and iOS 27.3 throws a systemError in
    // its place. What the bridge owes is the case name of whichever StoreKit threw.
    XCTAssertTrue(["networkError", "systemError"].contains(failure.code), failure.code)
  }

  // Purchase

  func testAPurchaseCarriesTheReferenceInLowercaseAndStaysUnfinished() async throws {
    try await requireStoreKitTesting()
    let result = await buy("name_standard", reference)
    XCTAssertEqual(result["status"] as? String, "purchased")
    let bought = try purchase(of: result)
    XCTAssertEqual(bought["reference"] as? String, reference.lowercased())
    XCTAssertEqual(bought["productIds"] as? [String], ["name_standard"])
    XCTAssertEqual(bought["state"] as? String, "purchased")
    XCTAssertEqual(bought["verified"] as? Bool, true)
    XCTAssertEqual(bought["revoked"] as? Bool, false)
    let key = try XCTUnwrap(bought["key"] as? String)
    // Nothing finishes on its own: the transaction is still open for the gateway's verdict.
    try requireAnUnfinishedListThatHolds()
    let stillOpen = await open()
    XCTAssertEqual(keys(stillOpen), [key])
  }

  // Stands for an app killed after paying: a core that never saw the purchase reads it from
  // Transaction.unfinished.
  func testACoreStartedAfterThePurchaseRecoversItFromTheUnfinishedList() async throws {
    try await requireStoreKitTesting()
    let bought = try purchase(of: await buy("domain_year", reference))
    let key = try XCTUnwrap(bought["key"] as? String)
    try requireAnUnfinishedListThatHolds()
    let fresh = VoltzStoreCore()
    let recovered = await withCheckedContinuation { done in
      fresh.openPurchases { done.resume(returning: $0) }
    }
    let found = try XCTUnwrap(recovered.first { $0["key"] as? String == key })
    XCTAssertEqual(found["reference"] as? String, reference.lowercased())
    XCTAssertEqual(found["productIds"] as? [String], ["domain_year"])
  }

  func testFinishTakesOnlyTheTransactionWithThatId() async throws {
    try await requireStoreKitTesting()
    let long = await buy("name_long", reference)
    let four = await buy("name_four", reference)
    let first = try XCTUnwrap(try purchase(of: long)["key"] as? String)
    let second = try XCTUnwrap(try purchase(of: four)["key"] as? String)
    XCTAssertNotEqual(first, second)
    try requireAnUnfinishedListThatHolds()
    let before = await open()
    XCTAssertEqual(Set(keys(before)), [first, second])
    let finished = await finish(first)
    XCTAssertTrue(finished)
    let after = try await open { keys($0) == [second] }
    XCTAssertEqual(keys(after), [second])
    // A repeated finish finds nothing, which is what makes repeating it harmless.
    let again = await finish(first)
    XCTAssertFalse(again)
    let unknown = await finish("0")
    XCTAssertFalse(unknown)
    let last = await open()
    XCTAssertEqual(keys(last), [second])
  }

  func testAReferenceThatIsNotAUUIDIsRefusedBeforeTheStoreOpens() async throws {
    let result = await buy("name_standard", "not-a-uuid")
    XCTAssertEqual(result["status"] as? String, "failed")
    XCTAssertEqual(result["code"] as? String, "invalidReference")
    XCTAssertTrue(session.allTransactions().isEmpty)
  }

  func testAProductTheStoreDoesNotListFailsAsUnavailable() async throws {
    try await requireStoreKitTesting()
    let result = await buy("no_such_product", reference)
    XCTAssertEqual(result["status"] as? String, "failed")
    XCTAssertEqual(result["code"] as? String, "productUnavailable")
  }

  func testACancelledPurchaseFinishesNothing() async throws {
    try await requireStoreKitTesting()
    guard #available(iOS 17.0, *) else { throw XCTSkip("setSimulatedError needs iOS 17") }
    try await session.setSimulatedError(.generic(.userCancelled), forAPI: .purchase)
    let result = await buy("name_standard", reference)
    // StoreKit answers a simulated cancel as it answers the sheet's own, with the result and no error.
    XCTAssertEqual(result["status"] as? String, "cancelled")
    // The iOS 26.5 runtime keeps a failed transaction for the cancel, and iOS 27.3 keeps none.
    XCTAssertFalse(session.allTransactions().contains { $0.state != .failed })
    let stillOpen = await open()
    XCTAssertTrue(stillOpen.isEmpty)
  }

  func testANetworkFailureMidPurchaseFinishesNothing() async throws {
    try await requireStoreKitTesting()
    guard #available(iOS 17.0, *) else { throw XCTSkip("setSimulatedError needs iOS 17") }
    try await session.setSimulatedError(.generic(.networkError(URLError(.networkConnectionLost))), forAPI: .purchase)
    let result = await buy("name_five", reference)
    XCTAssertEqual(result["status"] as? String, "failed")
    XCTAssertEqual(result["code"] as? String, "networkError")
    let stillOpen = await open()
    XCTAssertTrue(stillOpen.isEmpty)
  }

  func testAPurchaseErrorKeepsItsCaseName() async throws {
    try await requireStoreKitTesting()
    guard #available(iOS 17.0, *) else { throw XCTSkip("setSimulatedError needs iOS 17") }
    try await session.setSimulatedError(.purchase(.purchaseNotAllowed), forAPI: .purchase)
    let result = await buy("name_short", reference)
    XCTAssertEqual(result["code"] as? String, "purchaseNotAllowed")
  }

  // The gateway decides about an unverified transaction by asking Apple, so it is relayed, not dropped.
  func testAnUnverifiedPurchaseIsRelayedAsUnverified() async throws {
    try await requireStoreKitTesting()
    guard #available(iOS 17.0, *) else { throw XCTSkip("setSimulatedError needs iOS 17") }
    try await session.setSimulatedError(.verification(.invalidSignature), forAPI: .verification)
    let result = await buy("name_standard", reference)
    XCTAssertEqual(result["status"] as? String, "purchased")
    XCTAssertEqual(try purchase(of: result)["verified"] as? Bool, false)
  }

  // iOS 17 and later take purchase(confirmIn:), which needs a window scene; the host app has the one
  // its scene manifest declares.
  func testTheHostAppHasAWindowSceneToConfirmIn() async {
    let scene = await MainActor.run { VoltzStoreCore.activeScene() }
    XCTAssertNotNil(scene)
  }

  // Codegen maps the module name to the adapter class, and React Native creates the module by that
  // class name at run time, so a class that is missing or answers another name leaves the store
  // unavailable with no build error.
  func testTheBuiltAppRegistersTheStoreModuleUnderTheSpecName() throws {
    let registry: AnyClass = try XCTUnwrap(NSClassFromString("RCTModuleProviders"))
    let providers = try XCTUnwrap(
      (registry as AnyObject).perform(NSSelectorFromString("moduleProviders"))?.takeUnretainedValue() as? NSDictionary
    )
    let adapter = try XCTUnwrap(providers["NativeVoltzStore"] as? NSObject)
    let adapterClass: AnyClass = type(of: adapter)
    XCTAssertEqual(NSStringFromClass(adapterClass), "RCTNativeVoltzStore")
    let name = (adapterClass as AnyObject).perform(NSSelectorFromString("moduleName"))?.takeUnretainedValue() as? String
    XCTAssertEqual(name, "NativeVoltzStore")
    let methods = [
      "loadProducts:resolve:reject:", "buy:reference:accountId:resolve:reject:", "openPurchases:reject:",
      "finish:resolve:reject:", "takeQueued:reject:", "invalidate",
    ]
    for method in methods {
      XCTAssertTrue(adapter.responds(to: NSSelectorFromString(method)), method)
    }
  }

  // Ask to Buy and other late outcomes

  func testAskToBuyPendsAndTheApprovalArrivesThroughUpdates() async throws {
    try await requireStoreKitTesting()
    let approved = try await relayed("name_standard") { try await self.buyApprovedLater("name_standard", $0) }
    try requireAnUnfinishedListThatHolds()
    let afterApproval = try await open { !$0.isEmpty }
    XCTAssertEqual(keys(afterApproval), [try XCTUnwrap(approved["key"] as? String)])
  }

  // Apple does not tell the app about a declined request. Whatever arrives is printed for the record,
  // and nothing may be left open to confirm. A purchase made outside the app is relayed first, so the
  // record is that of a core that was listening.
  func testAskToBuyDeclinedLeavesNothingOpen() async throws {
    guard #available(iOS 17.0, *) else { throw XCTSkip("buyProduct(identifier:options:) needs iOS 17") }
    try await requireStoreKitTesting()
    _ = try await relayed("name_long") { reference in
      let token = try XCTUnwrap(UUID(uuidString: reference))
      _ = try await self.session.buyProduct(identifier: "name_long", options: [.appAccountToken(token)])
    }
    session.clearTransactions()
    session.askToBuyEnabled = true
    let result = await buy("name_standard", reference)
    XCTAssertEqual(result["status"] as? String, "pending")
    let asked = try XCTUnwrap(session.allTransactions().first { $0.pendingAskToBuyConfirmation })
    try session.declineAskToBuyTransaction(identifier: asked.identifier)
    // An update of the purchase above can still be queued, so only one of the declined product ends it.
    let seen = UpdateLog()
    _ = await waitForUpdate(timeout: 8, seen: seen) { $0["productIds"] as? [String] == ["name_standard"] }
    print("VOLTZ-STORE-RECORD declined Ask to Buy relayed \(seen.all.count) update(s): \(seen.all)")
    let stillOpen = await open()
    XCTAssertTrue(stillOpen.isEmpty)
  }

  // A purchase interrupted by a required action (terms, payment details) resolves later and arrives
  // through Transaction.updates, not as the answer to the purchase.
  func testAnInterruptedPurchaseArrivesThroughUpdatesOnceResolved() async throws {
    try await requireStoreKitTesting()
    let resolved = try await relayed("name_four") { try await self.buyResolvedLater("name_four", $0) }
    print("VOLTZ-STORE-RECORD interrupted purchase relayed \(resolved)")
    try requireAnUnfinishedListThatHolds()
    let stillOpen = try await open { !$0.isEmpty }
    XCTAssertEqual(keys(stillOpen), [try XCTUnwrap(resolved["key"] as? String)])
  }

  // An update can be lost, so the app reads the open purchases again when it launches, returns to the
  // foreground and connects a wallet. This core never listens, and what was approved or resolved later
  // is listed under its own reference and finished from there. The host app's own core may still hear
  // the update, so the case holds the list and the finish, whatever the listeners heard.
  func testAPurchaseNoUpdateReportedIsStillOpen() async throws {
    try await requireStoreKitTesting()
    try requireAnUnfinishedListThatHolds()
    for make in [buyApprovedLater, buyResolvedLater] {
      session.resetToDefaultState()
      session.disableDialogs = true
      session.clearTransactions()
      let reference = UUID().uuidString.lowercased()
      try await make("name_standard", reference)
      let isMine: ([[String: Any]]) -> Bool = { $0.map { $0["reference"] as? String } == [reference] }
      let listed = try await open(until: isMine)
      XCTAssertTrue(isMine(listed), "the open purchases read \(listed)")
      let finished = await finish(try XCTUnwrap(listed.first?["key"] as? String))
      XCTAssertTrue(finished)
      let afterFinishing = try await open { $0.isEmpty }
      XCTAssertTrue(afterFinishing.isEmpty)
    }
  }

  // Buying a product whose last purchase is still unfinished answers purchased, and the local test
  // environment's two runtimes differ on what it answers. iOS 26.5 makes a second transaction with the
  // second order's reference. iOS 27.3 charges nothing and hands the first transaction back, under the
  // first order's reference, so an answer to buy() can belong to another order. The App Store's own
  // answer is not measured here.
  func testBuyingAProductStillUnfinishedAgain() async throws {
    try await requireStoreKitTesting()
    let nextReference = "7f9619ff-8b86-d011-b42d-00c04fc964ff"
    let first = try purchase(of: await buy("name_standard", reference))
    let again = await buy("name_standard", nextReference)
    print("VOLTZ-STORE-RECORD second purchase of an unfinished consumable answered \(again)")
    XCTAssertEqual(again["status"] as? String, "purchased")
    let second = try purchase(of: again)
    let firstKey = try XCTUnwrap(first["key"] as? String)
    let secondKey = try XCTUnwrap(second["key"] as? String)
    // A transaction always reads with the reference it was bought under.
    XCTAssertEqual(second["reference"] as? String, secondKey == firstKey ? reference.lowercased() : nextReference)
    XCTAssertEqual(session.allTransactions().count, Set([firstKey, secondKey]).count)
    try requireAnUnfinishedListThatHolds()
    let stillOpen = await open()
    XCTAssertEqual(Set(keys(stillOpen)), [firstKey, secondKey])
  }

  func testARefundedUnfinishedPurchaseIsRelayedAsRevoked() async throws {
    try await requireStoreKitTesting()
    let bought = try purchase(of: await buy("name_five", reference))
    let key = try XCTUnwrap(bought["key"] as? String)
    try session.refundTransaction(identifier: try XCTUnwrap(UInt(key)))
    try requireAnUnfinishedListThatHolds()
    let isRevoked: ([String: Any]) -> Bool = { $0["key"] as? String == key && $0["revoked"] as? Bool == true }
    let found = try await open { $0.contains(where: isRevoked) }.first { $0["key"] as? String == key }
    print("VOLTZ-STORE-RECORD refunded unfinished purchase reads \(String(describing: found))")
    XCTAssertEqual(try XCTUnwrap(found)["revoked"] as? Bool, true)
  }

  // The queue

  func testUpdatesWaitUntilDrainedAndThenGoStraightToTheEmitter() {
    core.relay(update("1"))
    core.relay(update("2"))
    var emitted: [String] = []
    let drained = core.takeQueued { update in
      emitted.append(((update["purchases"] as? [[String: Any]])?.first?["key"] as? String) ?? "")
    }
    XCTAssertEqual(drained.compactMap { ($0["purchases"] as? [[String: Any]])?.first?["key"] as? String }, ["1", "2"])
    core.relay(update("3"))
    XCTAssertEqual(emitted, ["3"])
    // A second drain is empty, so nothing reaches the JS side twice.
    XCTAssertTrue(core.takeQueued { _ in }.isEmpty)
  }

  func testADetachedCoreQueuesAgain() {
    var emitted = 0
    _ = core.takeQueued { _ in emitted += 1 }
    core.detach()
    core.relay(update("4"))
    XCTAssertEqual(emitted, 0)
    let drained = core.takeQueued { _ in }
    XCTAssertEqual(drained.count, 1)
  }

  func testTheQueueKeepsTheNewestHundred() {
    for index in 0...VoltzStoreCore.queueLimit {
      core.relay(update(String(index)))
    }
    let drained = core.takeQueued { _ in }
    XCTAssertEqual(drained.count, VoltzStoreCore.queueLimit)
    XCTAssertEqual((drained.first?["purchases"] as? [[String: Any]])?.first?["key"] as? String, "1")
    XCTAssertEqual((drained.last?["purchases"] as? [[String: Any]])?.first?["key"] as? String, String(VoltzStoreCore.queueLimit))
  }

  func testStoreKitErrorsMapToTheirCaseNames() {
    XCTAssertEqual(VoltzStoreCore.code(of: StoreKitError.userCancelled), "userCancelled")
    XCTAssertEqual(VoltzStoreCore.code(of: StoreKitError.networkError(URLError(.timedOut))), "networkError")
    XCTAssertEqual(VoltzStoreCore.code(of: StoreKitError.notAvailableInStorefront), "notAvailableInStorefront")
    XCTAssertEqual(VoltzStoreCore.code(of: StoreKitError.systemError(URLError(.unknown))), "systemError")
    XCTAssertEqual(VoltzStoreCore.code(of: Product.PurchaseError.productUnavailable), "productUnavailable")
    XCTAssertEqual(VoltzStoreCore.code(of: Product.PurchaseError.purchaseNotAllowed), "purchaseNotAllowed")
    XCTAssertEqual(VoltzStoreCore.code(of: URLError(.badURL)), "unknown")
    if #available(iOS 18.4, *) {
      XCTAssertEqual(VoltzStoreCore.code(of: StoreKitError.unsupported), "unsupported")
    }
  }
}
