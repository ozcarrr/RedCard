/** The authenticated manager, decoded from the JWT and stored on `req.user`. */
export interface AuthUser {
  id: number;
  username: string;
  role: 'manager' | 'admin';
}
