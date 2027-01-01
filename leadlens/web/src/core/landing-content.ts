export interface LandingFeature {
  readonly num: string;
  readonly title: string;
  readonly body: string;
}

export interface LandingFaq {
  readonly question: string;
  readonly answer: string;
}

export const SITE_URL = "https://leadlens-app.leadlens-ravana.workers.dev";

export const LANDING_FEATURES: ReadonlyArray<LandingFeature> = [
  {
    num: "01",
    title: "Built for Indian visiting cards",
    body: "Recognises English card text, handles +91 and 10-digit mobile numbers for calling and WhatsApp links, and catches duplicate contacts automatically.",
  },
  {
    num: "02",
    title: "Badge & QR lead capture for exhibitions",
    body: "Scan attendee badges or contact QR codes on the booth floor, tag every lead to an event, track follow-up status, and export clean CSV sheets.",
  },
  {
    num: "03",
    title: "On-device OCR with no forced sign-up",
    body: "Free scans are read right in your browser with Tesseract.js, so card photos stay on your phone. Start free with zero accounts or API keys required; sign in only if you want sync and AI review.",
  },
];

export const LANDING_FAQS: ReadonlyArray<LandingFaq> = [
  {
    question: "Is LeadLens a free business card scanner app?",
    answer:
      "Yes. The free tier needs no account or API key. You can scan business cards, visiting cards, event badges, and contact QR codes, save leads on your device, and export them as CSV. If you sign in, optional plans add cloud sync, AI card review, team workspaces, and a digital visiting card.",
  },
  {
    question: "Are my card or badge photos uploaded to a server?",
    answer:
      "Not on the free tier: text recognition runs inside your browser, and your photos and saved leads stay in browser storage. If you sign in and use AI review, that card photo is sent to the AI service to be read; cloud sync uploads lead details, while card photos stay on your device.",
  },
  {
    question: "Does it work as a visiting card scanner in India?",
    answer:
      "Yes. LeadLens reads English text on printed visiting cards and handles Indian +91 and 10-digit mobile numbers for one-tap calling, WhatsApp links, and duplicate detection.",
  },
  {
    question: "Can I use LeadLens as a lead capture app for exhibitions?",
    answer:
      "Yes. You can create events with dates, locations, and posters, tag scanned business cards and badge leads to each show, track lead status, add notes, and export everything as a CSV file when you get back.",
  },
  {
    question: "Does the badge scanner app work offline?",
    answer:
      "The app shell is installable as a PWA and opens offline. Your first scan needs an internet connection to download the OCR engine and English language data (about 4 MB), and those files are not yet cached for guaranteed offline OCR on later visits.",
  },
  {
    question: "Which languages and QR codes are supported?",
    answer:
      "OCR currently supports English text and works best on sharp, evenly lit photos laid on a darker surface. Contact QR codes are read directly on your device without automatically opening embedded links.",
  },
];
