/**
 * Google／LINE 登入失敗時，Better Auth 會帶 ?error=代碼 回到登入頁；這裡轉成給顧客看的中文。
 */
export function oauthErrorMessage(code: string | null | undefined): string | null {
	if (!code) return null;
	if (['state_mismatch', 'state_not_found', 'please_restart_the_process', 'invalid_state'].includes(code)) {
		return '登入沒有完成：可能是等太久，或登入途中換了瀏覽器（例如從 LINE 開啟）。請用 Safari 或 Chrome 開啟本頁，再按一次登入。';
	}
	if (['access_denied', 'OAuthCallbackError', 'oauth_error', 'oauth_code_verification_failed'].includes(code)) {
		return '授權已取消或失敗，請再試一次。';
	}
	if (['account_already_linked_to_different_user', 'email_doesn\'t_match'].includes(code)) {
		return '這個帳號已綁定其他會員，請改用原本的方式登入。';
	}
	if (/^[a-z_']+$/i.test(code)) return '登入沒有完成，請再試一次。';
	return code;
}
