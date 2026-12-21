// Default landing page copy for the public marketing site (/).
// Stored sections are merged over these defaults by mergeLandingContent()
// so the public page can never crash on missing keys.

export const LANDING_CONTENT_SECTIONS = [
  'navbar',
  'hero',
  'workflowCard',
  'stats',
  'features',
  'howItWorks',
  'useCases',
  'plans',
  'faq',
  'footerCta',
];

export const DEFAULT_LANDING_CONTENT = {
  navbar: {
    brandName: 'AI Powered Social Hub',
    brandSubtitle: 'PDF Studio & WhatsApp Delivery',
    links: {
      features: 'Features',
      howItWorks: 'How it works',
      plans: 'Plans',
      faq: 'FAQ',
    },
    buttons: {
      clientLogin: 'Client Login',
      primaryCta: 'Start Free Trial',
      workspaceButton: 'Open Workspace',
    },
  },
  hero: {
    badge: 'Multi-Tenant SaaS · Gujarati, Hindi & English',
    headline: 'Design Once. Personalize Thousands. Deliver on WhatsApp.',
    subtitle:
      'Upload your own invitation, voter slip, or certificate PDF, connect an Excel or CSV sheet, and send each recipient their own personalized PDF or WhatsApp message in minutes.',
    primaryCta: 'Start Free Trial',
    secondaryCta: 'See how it works',
  },
  workflowCard: {
    title: 'Multi-Tenant SaaS Workflow',
    rightBadge: 'Upload-Your-Own PDF',
    steps: [
      {
        number: '01',
        title: 'Provision Client Workspace',
        roleBadge: 'Super Admin',
        description:
          'Super Admin creates an isolated workspace, sets quotas, and appoints a Client Admin.',
      },
      {
        number: '02',
        title: 'Upload Your Own PDF & Excel',
        roleBadge: 'Client Workspace',
        description:
          'Client teams upload any multi-page PDF design, draw field boxes, and import Excel/CSV rows.',
      },
      {
        number: '03',
        title: 'Deliver via Linked WhatsApp',
        roleBadge: 'WhatsApp Delivery',
        description:
          'Background queues generate personalized PDFs and send each file directly to the recipient.',
      },
    ],
    footerTags: ['Real-time Status & Background Delivery', 'Role-Based Access Control'],
  },
  stats: [
    { value: 'Multi-Page', label: 'Client PDF Uploads', chipClass: 'chip', note: 'Upload your own PDFs & draw fields' },
    { value: '5,000', label: 'Rows Per Bulk Batch', chipClass: 'chip--mint', note: 'Excel (.xlsx) & CSV supported' },
    { value: '3 Scripts', label: 'English · Gujarati · Hindi', chipClass: 'chip--peach', note: 'Clean PDF overlay rendering' },
    { value: '100%', label: 'Workspace Isolation', chipClass: 'chip--lavender', note: 'Opt-out & role-based security' },
  ],
  features: {
    eyebrow: 'Features',
    heading: 'Everything You Need in One Workspace',
    subtitle:
      'Built for real-world bulk invitations, civic slips, certificates, and personalized WhatsApp outreach.',
    items: [
      { id: 'whatsapp-campaigns', icon: 'MessageOutlined', chipClass: 'chip--mint', title: 'WhatsApp Campaigns', description: 'Link your sender number via QR code and send personalized text broadcasts with live DM previews.' },
      { id: 'excel-import', icon: 'FileExcelOutlined', chipClass: 'chip', title: 'Excel & CSV Import', description: 'Upload spreadsheets with automatic duplicate detection, country-code handling, and formula-safe export.' },
      { id: 'dynamic-fields', icon: 'FormOutlined', chipClass: 'chip--peach', title: 'Dynamic Custom Fields', description: 'Create custom fields like Ward Number, Booth, Table, or Family Name per workspace in seconds.' },
      { id: 'template-studio', icon: 'EditOutlined', chipClass: 'chip--lavender', title: 'Interactive Template Studio', description: 'Upload any PDF, drag to draw placement boxes on any page, and preview wrap-aware auto-fit typography.' },
      { id: 'bulk-pdfs', icon: 'FilePdfOutlined', chipClass: 'chip--pink', title: 'Bulk Personalized PDFs', description: 'Generate hundreds or thousands of individualized multi-page PDF cards in memory-safe batches.' },
      { id: 'pdf-delivery', icon: 'SendOutlined', chipClass: 'chip--mint', title: 'Direct WhatsApp PDF Delivery', description: 'Deliver each person’s unique PDF directly to their WhatsApp number without downloading giant ZIPs.' },
      { id: 'team-access', icon: 'TeamOutlined', chipClass: 'chip--peach', title: 'Role-Based Team Access', description: 'Separate Super Admin, Workspace Owner, and Team Staff portals with per-feature ON/OFF switches.' },
      { id: 'reports', icon: 'BarChartOutlined', chipClass: 'chip', title: 'Audit & Delivery Reports', description: 'Track every sent or failed PDF and message in unified delivery logs with retry support.' },
    ],
  },
  howItWorks: {
    eyebrow: 'Workflow',
    heading: 'How It Works in 4 Simple Steps',
    subtitle: 'From spreadsheet upload to verified WhatsApp delivery without manual file renaming.',
    steps: [
      { stepLabel: '01', title: 'Import Contacts or Excel', description: 'Upload a .xlsx or .csv file or select a saved Contact Group.' },
      { stepLabel: '02', title: 'Upload Your PDF', description: 'Upload your own single or multi-page PDF design and draw field boxes.' },
      { stepLabel: '03', title: 'Preview & Generate', description: 'Jump to any row, verify auto-fit text in Gujarati, Hindi, or English, and generate.' },
      { stepLabel: '04', title: 'Deliver on WhatsApp', description: 'Send personalized PDFs or messages directly via your linked WhatsApp number.' },
    ],
  },
  useCases: {
    eyebrow: 'Use Cases',
    heading: 'Built for Every Organization',
    subtitle: 'Explore how different teams use AI Powered Social Hub every day.',
    tabs: [
      {
        id: 'wedding',
        tabLabel: 'Wedding Studios',
        chipClass: 'chip--pink',
        badge: 'Wedding Studios',
        headline: 'Send 1,000+ personalized wedding cards in minutes',
        description:
          'Upload your Canva or designer PDF once, draw a box for Guest Name, import your Excel guest list, and deliver individual PDFs on WhatsApp.',
        bullets: ['Supports English, Gujarati & Hindi names', 'Multi-page invitations with custom fonts', 'Zero manual renaming or ZIP emailing'],
      },
      {
        id: 'civic',
        tabLabel: 'Election & Civic',
        chipClass: 'chip',
        badge: 'Election & Civic',
        headline: 'Booth slips & ward updates at scale',
        description:
          'Generate personalized voter information slips with booth number, polling station, and ward details, and track every WhatsApp delivery.',
        bullets: ['Built-in opt-out & consent compliance', 'Instant search & jump-to-row for large lists', 'Retry failed deliveries without duplicates'],
      },
      {
        id: 'schools',
        tabLabel: 'Schools & Colleges',
        chipClass: 'chip--mint',
        badge: 'Schools & Colleges',
        headline: 'Certificates, admit cards & fee receipts',
        description:
          'Produce individualized achievement certificates or event passes from a student spreadsheet and send them directly to parents or students.',
        bullets: ['Auto-fit long student names inside boxes', 'Landscape & portrait PDF layouts', 'Role-based staff access controls'],
      },
      {
        id: 'ngo',
        tabLabel: 'NGOs & Community',
        chipClass: 'chip--peach',
        badge: 'NGOs & Community',
        headline: 'Donor receipts & event passes',
        description:
          'Keep donor and volunteer groups organized, run festival greetings from Excel, and audit every message sent by your team.',
        bullets: ['WhatsApp DM preview before blasting', 'Quick emoji templates for greetings', 'Full delivery & audit trail in Reports'],
      },
      {
        id: 'business',
        tabLabel: 'Business Marketing',
        chipClass: 'chip--lavender',
        badge: 'Business Marketing',
        headline: 'VIP passes, summit invites & updates',
        description:
          'Run targeted WhatsApp broadcasts from Excel or saved groups with personalized placeholders and clear usage limits per workspace.',
        bullets: ['Multi-workspace isolation for agencies', 'No phonebook saving required to send', 'Live delivery status & failure reasons'],
      },
    ],
  },
  plans: {
    eyebrow: 'Plans',
    heading: 'Simple, Quota-Aware Plans',
    subtitle:
      'Every workspace includes clear limits for team users, WhatsApp numbers, monthly messages, PDFs, and storage.',
    items: [
      {
        id: 'starter',
        name: 'Starter',
        badge: 'Free Trial',
        price: 'Free Trial',
        tagline: 'For small events & testing',
        chipClass: 'chip',
        bullets: ['2 Team Users', '1 WhatsApp Number', '1,000 Monthly Messages', '500 Monthly PDFs', '250 MB Storage'],
        ctaLabel: 'Start Free Trial',
        ctaHref: '/login',
        isPopular: false,
      },
      {
        id: 'growth',
        name: 'Growth',
        badge: 'Most Popular',
        price: '₹2,499 / mo',
        tagline: 'For wedding studios & local campaigns',
        chipClass: 'chip--mint',
        bullets: ['10 Team Users', '5 WhatsApp Numbers', '25,000 Monthly Messages', '10,000 Monthly PDFs', '5 GB Storage'],
        ctaLabel: 'Start Growth Trial',
        ctaHref: '/login',
        isPopular: true,
      },
      {
        id: 'enterprise',
        name: 'Enterprise',
        badge: '',
        price: 'Custom',
        tagline: 'For agencies, schools & civic drives',
        chipClass: 'chip--lavender',
        bullets: ['Unlimited Team Users', '20+ WhatsApp Numbers', '100,000+ Monthly Messages', '50,000+ Monthly PDFs', 'Dedicated Support'],
        ctaLabel: 'Contact Sales',
        ctaHref: '/login',
        isPopular: false,
      },
    ],
  },
  faq: {
    eyebrow: 'FAQ',
    heading: 'Frequently Asked Questions',
    subtitle: 'Everything you need to know about privacy, WhatsApp linking, fonts, and team roles.',
    items: [
      {
        id: 'faq-1',
        question: 'How does data privacy & opt-out compliance work?',
        answer:
          'Every contact includes consent tracking and an explicit Opt-Out toggle. Opted-out numbers are automatically excluded from both WhatsApp text campaigns and bulk PDF deliveries, and every action is recorded in the workspace audit log.',
      },
      {
        id: 'faq-2',
        question: 'How does WhatsApp sending work without paid Cloud API fees?',
        answer:
          'Your workspace links a WhatsApp number via QR code or pairing code (like WhatsApp Web). Messages and personalized PDFs are sent directly through your linked number, and recipients do not need to be saved in your phonebook.',
      },
      {
        id: 'faq-3',
        question: 'Are Gujarati and Hindi names supported inside generated PDFs?',
        answer:
          'Yes. Our PDF engine includes a dedicated Chromium HTML-overlay renderer for non-Latin scripts, ensuring Gujarati and Hindi names render cleanly inside your chosen placement boxes.',
      },
      {
        id: 'faq-4',
        question: 'Can I invite team members and restrict what they can access?',
        answer:
          'Yes. Workspace Owners can create staff accounts, assign roles, and toggle individual permissions (View, Add, Edit, Delete, Import, Export, Send) per feature. Staff only see the tools they are permitted to use.',
      },
      {
        id: 'faq-5',
        question: 'Can we upload our own Canva or designer PDF templates?',
        answer:
          'Yes. Upload any multi-page PDF in Template Studio, drag to draw boxes on any page, link each box to an Excel/CSV column, preview every row with wrap-aware auto-fit, and generate or send in bulk.',
      },
      {
        id: 'faq-6',
        question: 'Can we export contacts and delivery logs?',
        answer:
          'Yes. Contacts and custom fields export cleanly to Excel (.xlsx) with formula-injection protection, and Reports provides filterable delivery logs for both PDFs and WhatsApp messages.',
      },
    ],
  },
  footerCta: {
    heading: 'Ready to Send Personalized PDFs & Messages?',
    subtitle:
      'Sign in to your organization workspace to import contacts, design templates, and deliver on WhatsApp.',
    primaryButton: { label: 'Client & Staff Login', href: '/login' },
    copyrightText: '© 2026 AI Powered Social Hub · v1.4.0',
    footerLinks: {
      features: 'Features',
      plans: 'Plans',
      faq: 'FAQ',
      clientLogin: 'Client Login',
    },
  },
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Merges one saved value over the default. Arrays are replaced wholesale when
// the saved value is a valid non-empty array (faq.items also accepts an
// explicitly saved empty array). Objects merge recursively.
function mergeValue(defaultValue, savedValue, { allowEmptyArray = false } = {}) {
  if (savedValue === undefined || savedValue === null) {
    return defaultValue;
  }
  if (Array.isArray(defaultValue)) {
    if (!Array.isArray(savedValue)) {
      return defaultValue;
    }
    if (savedValue.length === 0) {
      return allowEmptyArray ? savedValue : defaultValue;
    }
    return savedValue;
  }
  if (isPlainObject(defaultValue)) {
    if (!isPlainObject(savedValue)) {
      return defaultValue;
    }
    const merged = { ...defaultValue };
    for (const key of Object.keys(defaultValue)) {
      merged[key] = mergeValue(defaultValue[key], savedValue[key], {
        allowEmptyArray: key === 'items' && allowEmptyArray,
      });
    }
    return merged;
  }
  return savedValue;
}

/**
 * Safely merges a saved JSONB payload over DEFAULT_LANDING_CONTENT.
 * Never throws on null/undefined/partial input — every section falls back
 * to defaults so the public landing page always renders.
 */
export function mergeLandingContent(savedContent) {
  if (!isPlainObject(savedContent)) {
    return structuredClone(DEFAULT_LANDING_CONTENT);
  }
  const merged = {};
  for (const section of LANDING_CONTENT_SECTIONS) {
    const allowEmpty = section === 'faq';
    merged[section] = mergeValue(DEFAULT_LANDING_CONTENT[section], savedContent[section], {
      allowEmptyArray: allowEmpty,
    });
  }
  return merged;
}
