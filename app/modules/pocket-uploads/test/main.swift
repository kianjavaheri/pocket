// Driven by run.mjs: one process is one run of the app.
//   <dir> <url> <token> start <partSize> <file>...      hand files over, wait until all are over
//   ... --quit-after <n>                                 exit abruptly once n parts are in
//   ... resume | retry | remove                          what's left from last time
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
var args = Array(CommandLine.arguments.dropFirst())
var quitAfter = Int.max
if let i = args.firstIndex(of: "--quit-after") { quitAfter = Int(args[i + 1])!; args.removeSubrange(i...(i + 1)) }
let config = URLSessionConfiguration.default
config.timeoutIntervalForRequest = 10
let up = BackgroundUploader(directory: URL(fileURLWithPath: args[0]), configuration: config, token: { args[2] }, settle: 0.1, retryAfter: 0.1)
let lock = NSLock()
var most: [String: Int] = [:]
up.onChange = { job, sent in
  lock.lock()
  defer { lock.unlock() }
  most[job.id] = max(most[job.id] ?? 0, sent)
  if job.parts.filter({ $0.etag != nil }).count >= quitAfter { exit(9) }
}

func json(_ method: String, _ path: String, _ body: [String: Any]) -> [String: Any] {
  var req = URLRequest(url: URL(string: args[1] + path)!)
  req.httpMethod = method
  req.setValue("Bearer \(args[2])", forHTTPHeaderField: "authorization")
  req.setValue("application/json", forHTTPHeaderField: "content-type")
  req.httpBody = try! JSONSerialization.data(withJSONObject: body)
  var out: [String: Any] = [:]
  let wait = DispatchSemaphore(value: 0)
  URLSession.shared.dataTask(with: req) { data, _, _ in
    out = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
    wait.signal()
  }.resume()
  wait.wait()
  return out
}

switch args[3] {
case "start":
  for path in args[5...] {
    let file = URL(fileURLWithPath: path)
    let size = (try! FileManager.default.attributesOfItem(atPath: path)[.size] as! NSNumber).intValue
    let made = json("POST", "/api/uploads", ["filename": file.lastPathComponent, "sizeBytes": size, "mime": "audio/wav"])
    try! up.start(id: file.lastPathComponent, versionId: made["versionId"] as! String, name: file.lastPathComponent, file: file, partSize: made["partSize"] as! Int,
                  base: args[1], body: "{\"durationMs\":1234}", meta: "m")
    try! FileManager.default.removeItem(at: file) // The original isn't needed any more.
  }
case "retry": for (job, _) in up.list() { up.retry(job.id) }
case "remove": up.removeAll()
default: break
}

let limit = Date().addingTimeInterval(40)
Thread.sleep(forTimeInterval: 0.3)
while Date() < limit, up.list().contains(where: { $0.0.state == .sending || $0.0.state == .finishing }) { Thread.sleep(forTimeInterval: 0.05) }
let left = up.list().map { job, sent in
  ["id": job.id, "state": job.state.rawValue, "error": job.error ?? "", "sent": sent, "size": job.size, "answer": job.result != nil, "most": most[job.id] ?? 0] as [String: Any]
}
print(String(data: try! JSONSerialization.data(withJSONObject: left), encoding: .utf8)!)
