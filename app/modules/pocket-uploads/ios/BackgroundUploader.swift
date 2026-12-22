import Foundation

/// Sends files to Pocket through a background URLSession: once a file is handed over, iOS itself
/// uploads it, whether the phone is locked, another app is open or Pocket was closed by the system.
///
/// A file goes up in the parts the server asked for (each its own task, read from its own file on
/// disk), then one last request finishes the upload. What's been sent is written down after every
/// step, so a new launch picks up where the last one left off.
///
/// Foundation only, so test/main.swift can run it on a Mac.
final class BackgroundUploader: NSObject, URLSessionDataDelegate {
  enum State: String, Codable { case sending, finishing, done, failed }

  struct Part: Codable {
    let number: Int
    let size: Int
    var etag: String?
    var tries = 0
  }

  struct Job: Codable {
    let id: String
    let versionId: String
    let name: String
    let size: Int
    let base: String
    /// JSON for the last request (waveform, tempo…), without the parts.
    let body: String
    /// Whatever the caller wants back with the job.
    let meta: String
    let createdAt: Double
    var parts: [Part]
    var state: State = .sending
    var error: String?
    /// The server's answer to the last request.
    var result: String?
    var finishTries = 0
  }

  enum Failure: LocalizedError {
    case unreadable
    var errorDescription: String? { "Couldn't read that file." }
  }

  private static let maxTries = 8

  /// Called on any thread with a job that changed and the bytes sent so far.
  var onChange: ((Job, Int) -> Void)?
  /// Keeps the app awake while a short request runs; returns what to call when it's over.
  var keepAwake: () -> () -> Void = { {} }
  /// From the system, when it woke the app for finished uploads: called once they're all handled.
  private var wakeDone: (() -> Void)?

  private let dir: URL
  private let token: () -> String?
  private let retryAfter: Double
  private let queue = DispatchQueue(label: "pocket.uploads")
  private var session: URLSession!
  private let direct = URLSession(configuration: .ephemeral)

  // Only touched on `queue`.
  private var jobs: [String: Job] = [:]
  private var sent: [String: [Int: Int]] = [:]
  private var answers: [Int: Data] = [:]
  private var finishing = false
  private var lastTold: [String: Double] = [:]

  /// `settle`: how long to wait at launch for news of uploads that ended meanwhile, before sending what's missing.
  init(directory: URL, configuration: URLSessionConfiguration, token: @escaping () -> String?, settle: Double = 3, retryAfter: Double = 5) {
    dir = directory
    self.token = token
    self.retryAfter = retryAfter
    super.init()
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var plain = URLResourceValues()
    plain.isExcludedFromBackup = true
    var d = dir
    try? d.setResourceValues(plain)
    for file in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] where file.pathExtension == "json" {
      if let data = try? Data(contentsOf: file), let job = try? JSONDecoder().decode(Job.self, from: data) { jobs[job.id] = job }
    }
    // Pieces of a hand-over that was cut short.
    for folder in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    where folder.pathExtension == "parts" && jobs[folder.deletingPathExtension().lastPathComponent] == nil {
      try? FileManager.default.removeItem(at: folder)
    }
    let ops = OperationQueue()
    ops.underlyingQueue = queue
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: ops)
    if !jobs.isEmpty { queue.asyncAfter(deadline: .now() + settle) { self.catchUp() } }
  }

  // MARK: - From the app

  /// Copies the file into parts and hands them over. The original isn't needed after this returns.
  func start(id: String, versionId: String, name: String, file: URL, partSize: Int, base: String, body: String, meta: String) throws {
    let size = ((try FileManager.default.attributesOfItem(atPath: file.path))[.size] as? NSNumber)?.intValue ?? 0
    guard size > 0, partSize > 0 else { throw Failure.unreadable }
    let count = (size + partSize - 1) / partSize
    let folder = partsFolder(id)
    try? FileManager.default.removeItem(at: folder)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    do {
      try split(file, size: size, partSize: partSize, count: count, into: folder)
      let parts = (1...count).map { Part(number: $0, size: min(partSize, size - ($0 - 1) * partSize)) }
      let job = Job(id: id, versionId: versionId, name: name, size: size, base: base, body: body, meta: meta, createdAt: Date().timeIntervalSince1970, parts: parts)
      try queue.sync {
        try JSONEncoder().encode(job).write(to: jobFile(id), options: .atomic)
        jobs[id] = job
        for p in parts { send(p, of: job) }
      }
    } catch {
      try? FileManager.default.removeItem(at: folder)
      throw error
    }
  }

  func list() -> [(Job, Int)] {
    queue.sync { jobs.values.sorted { $0.createdAt < $1.createdAt }.map { ($0, bytesSent($0)) } }
  }

  /// Tries a failed one again, sending only what's missing.
  func retry(_ id: String) {
    queue.async {
      guard var job = self.jobs[id], job.state == .failed else { return }
      job.state = .sending
      job.error = nil
      job.finishTries = 0
      for i in job.parts.indices { job.parts[i].tries = 0 }
      self.save(job)
      self.catchUp()
    }
  }

  /// Stops it (if it's still going) and forgets it.
  func remove(_ id: String) {
    queue.sync { drop([id]) }
  }

  func removeAll() {
    queue.sync { drop(Array(jobs.keys)) }
  }

  /// The system started or woke the app for these uploads. `done` is called when they're all dealt with.
  func woke(_ done: @escaping () -> Void) {
    queue.async { self.wakeDone = done }
    // The news may have come in before this was called: never leave the system waiting.
    queue.asyncAfter(deadline: .now() + 20) { self.wakeOver() }
  }

  /// Puts back anything that isn't on its way but should be.
  func check() {
    queue.async { self.catchUp() }
  }

  // MARK: - Files

  private func jobFile(_ id: String) -> URL { dir.appendingPathComponent("\(id).json") }
  private func partsFolder(_ id: String) -> URL { dir.appendingPathComponent("\(id).parts") }
  private func partFile(_ id: String, _ number: Int) -> URL { partsFolder(id).appendingPathComponent("\(number)") }

  private func split(_ file: URL, size: Int, partSize: Int, count: Int, into folder: URL) throws {
    if count == 1 {
      // A clone: takes no time or space.
      try FileManager.default.copyItem(at: file, to: folder.appendingPathComponent("1"))
      return
    }
    let from = try FileHandle(forReadingFrom: file)
    defer { try? from.close() }
    for n in 1...count {
      let url = folder.appendingPathComponent("\(n)")
      guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
      let to = try FileHandle(forWritingTo: url)
      defer { try? to.close() }
      var left = min(partSize, size - (n - 1) * partSize)
      while left > 0 {
        let got = try autoreleasepool { () -> Int in
          guard let data = try from.read(upToCount: min(left, 1 << 20)), !data.isEmpty else { throw Failure.unreadable }
          try to.write(contentsOf: data)
          return data.count
        }
        left -= got
      }
    }
  }

  private func save(_ job: Job) {
    jobs[job.id] = job
    if let data = try? JSONEncoder().encode(job) { try? data.write(to: jobFile(job.id), options: .atomic) }
    tell(job, always: true)
  }

  private func drop(_ ids: [String]) {
    let gone = Set(ids)
    for id in ids {
      // Before its tasks are cancelled, so they aren't sent again.
      jobs[id] = nil
      sent[id] = nil
      lastTold[id] = nil
      try? FileManager.default.removeItem(at: jobFile(id))
      try? FileManager.default.removeItem(at: partsFolder(id))
    }
    cancelTasks { gone.contains($0) }
  }

  private func cancelTasks(of match: @escaping (String) -> Bool) {
    session.getAllTasks { tasks in
      for t in tasks { if let (id, _) = Self.target(t), match(id) { t.cancel() } }
    }
  }

  // MARK: - Sending

  private func bytesSent(_ job: Job) -> Int {
    job.state == .sending ? job.parts.reduce(0) { $0 + ($1.etag != nil ? $1.size : min($1.size, sent[job.id]?[$1.number] ?? 0)) } : job.state == .failed ? 0 : job.size
  }

  private func tell(_ job: Job, always: Bool = false) {
    let now = Date().timeIntervalSince1970
    if !always && now - (lastTold[job.id] ?? 0) < 0.25 { return }
    lastTold[job.id] = now
    onChange?(job, bytesSent(job))
  }

  /// A task carries its job and part in its description, which survives the app being closed. Part 0 is the last request.
  private static func target(_ task: URLSessionTask) -> (String, Int)? {
    guard let bits = task.taskDescription?.split(separator: "/"), bits.count == 2, let n = Int(bits[1]) else { return nil }
    return (String(bits[0]), n)
  }

  private func request(_ job: Job, _ method: String, _ path: String, type: String) -> URLRequest? {
    guard let url = URL(string: "\(job.base)/api/uploads/\(job.versionId)/\(path)"), let token = token() else { return nil }
    var req = URLRequest(url: url)
    req.httpMethod = method
    req.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
    req.setValue(type, forHTTPHeaderField: "content-type")
    return req
  }

  private func send(_ part: Part, of job: Job, after delay: Double = 0) {
    let file = partFile(job.id, part.number)
    guard FileManager.default.fileExists(atPath: file.path) else { return fail(job.id, "The file is gone. Add it again.") }
    guard let req = request(job, "PUT", "parts/\(part.number)", type: "application/octet-stream") else { return fail(job.id, "Sign in to upload this.") }
    let task = session.uploadTask(with: req, fromFile: file)
    task.taskDescription = "\(job.id)/\(part.number)"
    task.countOfBytesClientExpectsToSend = Int64(part.size)
    if delay > 0 { task.earliestBeginDate = Date().addingTimeInterval(delay) }
    task.resume()
  }

  private func fail(_ id: String, _ message: String) {
    guard var job = jobs[id], job.state != .failed else { return }
    job.state = .failed
    job.error = message
    sent[id] = nil
    save(job)
    cancelTasks { $0 == id }
  }

  private func catchUp() {
    session.getAllTasks { tasks in
      self.queue.async {
        let live = Set(tasks.filter { $0.state == .running || $0.state == .suspended }.compactMap(\.taskDescription))
        for job in self.jobs.values where job.state == .sending {
          for p in job.parts where p.etag == nil && !live.contains("\(job.id)/\(p.number)") { self.send(p, of: job) }
          if job.parts.allSatisfy({ $0.etag != nil }) { self.sentAll(job.id) }
        }
        for job in self.jobs.values where job.state == .finishing && job.finishTries > 0 && !live.contains("\(job.id)/0") { self.finishLater(job) }
        self.finishNext()
      }
    }
  }

  private func message(_ data: Data, _ status: Int) -> String {
    ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["message"] as? String ?? "Upload failed (\(status))."
  }

  private func partEnded(_ id: String, _ number: Int, status: Int, data: Data, error: Error?) {
    guard var job = jobs[id], job.state == .sending, let i = job.parts.firstIndex(where: { $0.number == number }), job.parts[i].etag == nil else { return }
    sent[id]?[number] = nil
    if error == nil, (200..<300).contains(status), let etag = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["etag"] as? String {
      job.parts[i].etag = etag
      try? FileManager.default.removeItem(at: partFile(id, number))
      save(job)
      if job.parts.allSatisfy({ $0.etag != nil }) { sentAll(id) }
      return
    }
    // The server's word is final, unless it's having trouble; a lost connection never is.
    let final = error == nil && (400..<500).contains(status) && status != 429 && status != 408
    job.parts[i].tries += 1
    let tries = job.parts[i].tries
    if final || tries >= Self.maxTries {
      fail(id, error == nil ? message(data, status) : "The connection kept dropping.")
    } else {
      save(job)
      send(job.parts[i], of: job, after: min(300, retryAfter * pow(2, Double(tries - 1))))
    }
  }

  // MARK: - The last request

  private func sentAll(_ id: String) {
    guard var job = jobs[id], job.state == .sending else { return }
    job.state = .finishing
    save(job)
    finishNext()
  }

  /// One at a time: each one can renumber or regroup songs.
  private func finishNext() {
    guard !finishing, let job = jobs.values.filter({ $0.state == .finishing && $0.finishTries == 0 }).min(by: { $0.createdAt < $1.createdAt }) else { return }
    guard let (req, body) = lastRequest(job) else { return fail(job.id, "Sign in to upload this.") }
    finishing = true
    let sleepy = keepAwake()
    var now = req
    now.httpBody = body
    now.timeoutInterval = 25
    direct.dataTask(with: now) { data, res, error in
      self.queue.async {
        self.finishing = false
        self.finishEnded(job.id, status: (res as? HTTPURLResponse)?.statusCode ?? 0, data: data ?? Data(), error: error)
        self.finishNext()
        sleepy()
      }
    }.resume()
  }

  private func lastRequest(_ job: Job) -> (URLRequest, Data)? {
    var body = ((try? JSONSerialization.jsonObject(with: Data(job.body.utf8))) as? [String: Any]) ?? [:]
    body["parts"] = job.parts.map { ["partNumber": $0.number, "etag": $0.etag ?? ""] as [String: Any] }
    guard let req = request(job, "POST", "complete", type: "application/json"), let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
    return (req, data)
  }

  private func finishEnded(_ id: String, status: Int, data: Data, error: Error?) {
    guard var job = jobs[id], job.state == .finishing else { return }
    job.finishTries += 1
    let done = error == nil && ((200..<300).contains(status) || (status == 404 && job.finishTries > 1))
    if done {
      // 404 on a second try: the first one got through, and the server found it already had this audio.
      job.state = .done
      job.result = status == 404 ? nil : String(data: data, encoding: .utf8)
      try? FileManager.default.removeItem(at: partsFolder(id))
      return save(job)
    }
    if (error == nil && (400..<500).contains(status) && status != 429 && status != 408) || job.finishTries > Self.maxTries {
      return fail(id, error == nil ? message(data, status) : "The connection kept dropping.")
    }
    save(job)
    finishLater(job)
  }

  /// From here on iOS does it, as soon as there's a connection, even if Pocket is suspended by then.
  private func finishLater(_ job: Job) {
    let id = job.id
    guard let (req, body) = lastRequest(job) else { return fail(id, "Sign in to upload this.") }
    let file = partFile(id, 0)
    try? FileManager.default.createDirectory(at: partsFolder(id), withIntermediateDirectories: true)
    guard (try? body.write(to: file)) != nil else { return fail(id, "There isn't enough storage space.") }
    let task = session.uploadTask(with: req, fromFile: file)
    task.taskDescription = "\(id)/0"
    task.earliestBeginDate = Date().addingTimeInterval(min(300, retryAfter * pow(2, Double(job.finishTries - 1))))
    task.resume()
  }

  // MARK: - URLSession

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    answers[dataTask.taskIdentifier, default: Data()].append(data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
    guard let (id, n) = Self.target(task), n > 0, let job = jobs[id], job.state == .sending else { return }
    sent[id, default: [:]][n] = Int(totalBytesSent)
    tell(job)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let data = answers.removeValue(forKey: task.taskIdentifier) ?? Data()
    guard let (id, n) = Self.target(task) else { return }
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    if n == 0 { finishEnded(id, status: status, data: data, error: error) } else { partEnded(id, n, status: status, data: data, error: error) }
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) { wakeOver() }

  private func wakeOver() {
    guard let done = wakeDone else { return }
    wakeDone = nil
    DispatchQueue.main.async(execute: done)
  }
}
