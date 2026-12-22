// Asks macOS itself what an automatic proxy file (standard input) says for an address: the file may come from the network,
// so it runs in the system's own evaluator, in a process that ends with it.
ObjC.import("Foundation");
ObjC.import("CFNetwork");
function run(argv) {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const file = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
  ObjC.bindFunction("CFNetworkCopyProxiesForAutoConfigurationScript", ["id", ["id", "id", "void *"]]);
  const found = ObjC.deepUnwrap($.CFNetworkCopyProxiesForAutoConfigurationScript(file, $.NSURL.URLWithString(argv[0]), null));
  const first = (found || [])[0];
  if (!first) return "";
  return [first.kCFProxyTypeKey.replace("kCFProxyType", ""), first.kCFProxyHostNameKey || "", first.kCFProxyPortNumberKey || ""].join(" ");
}
