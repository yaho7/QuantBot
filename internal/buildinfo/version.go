package buildinfo

// Version is the QuantBot release version reported by the server and CLI.
// Release builds override this at link time from the Git tag via -ldflags -X.
var Version = "3.1.8"
