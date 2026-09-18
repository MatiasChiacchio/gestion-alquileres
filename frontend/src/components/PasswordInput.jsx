import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function PasswordInput({ id, className = '', wrapperClassName = '', ...props }) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        id={id}
        type={showPassword ? 'text' : 'password'}
        className={`w-full ${className} pr-10`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShowPassword((visible) => !visible)}
        aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
        title={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
        tabIndex={-1}
        className="absolute right-2.5 top-1/2 mt-[2px] inline-flex -translate-y-1/2 items-center justify-center rounded p-1 text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-200"
      >
        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}
