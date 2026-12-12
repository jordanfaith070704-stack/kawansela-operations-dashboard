import { Wordmark } from "../wordmark";
import { LoginForm } from "./login-form";
import styles from "./login.module.css";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <div className={styles.brand}>
          <Wordmark />
        </div>
        <h1 className={styles.title}>Masuk</h1>
        <p className={styles.subtitle}>Gunakan akun Operator atau Master.</p>
        <LoginForm initialError={params.error} />
        {params.message && (
          <div className={`${styles.message} notice`}>{params.message}</div>
        )}
        <p className={styles.footer}>
          Lupa kata sandi? Hubungi Kawansela Master.
        </p>
      </section>
    </main>
  );
}
