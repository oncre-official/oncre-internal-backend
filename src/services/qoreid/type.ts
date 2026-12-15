export interface IQoreIdNinVerificationPayload {
  firstname: string;
  lastname: string;
  dob?: string;
  phone?: string;
  email?: string;
  gender?: string;
}

export type IQoreIdBvnVerificationPayload = IQoreIdNinVerificationPayload;

export interface IQoreIdFaceVerificationPayload {
  idNumber: string;
  photoBase64: string;
}
