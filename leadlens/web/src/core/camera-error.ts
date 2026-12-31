/** Explains a getUserMedia failure, given the name of the error it threw. */
export function cameraErrorMessage(errorName: string): string {
  switch (errorName) {
    case "NotAllowedError":
      return "Camera access is blocked. Allow it for this site in your browser settings, then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "The camera could not start. Close other apps that may be using it, then try again.";
    case "InsecureContextError":
      return "The camera only works when LeadLens is opened over HTTPS.";
    default:
      return "The camera could not be opened in this browser.";
  }
}
