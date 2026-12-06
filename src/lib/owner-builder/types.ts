export type ObUserRole = "owner" | "master";

export type ObVisitorType = "contractor" | "visitor" | "delivery";

export type ObUser = {
  id: string;
  username: string;
  role: ObUserRole;
  created_at: string;
  updated_at: string;
};

export type ObSiteSettings = {
  id: string;
  site_slug: string;
  site_name: string;
  site_address: string;
  principal_contractor_name: string;
  emergency_contact_phone: string;
  assembly_point: string;
  site_rules_text: string;
  updated_at: string;
};

export type ObSignIn = {
  id: string;
  site_slug: string;
  visitor_type: ObVisitorType;
  full_name: string;
  company_name: string;
  mobile_number: string;
  purpose: string;
  trade_role: string | null;
  white_card_number: string | null;
  white_card_photo_url: string | null;
  high_risk_licence: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  swms_acknowledged: boolean;
  induction_acknowledged: boolean;
  signature_data: string | null;
  sign_in_signature: string | null;
  sign_out_signature: string | null;
  signed_in_at: string;
  signed_out_at: string | null;
  auto_signed_out: boolean;
};

export type ObSignInInput = {
  siteSlug: string;
  visitorType: ObVisitorType;
  fullName: string;
  companyName: string;
  mobileNumber: string;
  purpose: string;
  tradeRole?: string | null;
  whiteCardNumber?: string | null;
  whiteCardPhotoUrl?: string | null;
  reuseWhiteCardPhoto?: boolean;
  highRiskLicence?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  swmsAcknowledged?: boolean;
  inductionAcknowledged?: boolean;
  signatureData?: string | null;
  signInSignature?: string | null;
};

export type ObLookupProfile = {
  visitor_type: ObVisitorType;
  full_name: string;
  company_name: string;
  mobile_number: string;
  trade_role: string | null;
  white_card_number: string | null;
  has_white_card_photo: boolean;
  high_risk_licence: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
};

export const OB_DEFAULT_SITE_SLUG = "main-site";
export const OB_SESSION_COOKIE = "ob_gate_session";
export const OB_WHITE_CARD_BUCKET = "ob-white-cards";
