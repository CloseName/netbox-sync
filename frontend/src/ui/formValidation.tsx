import {useState} from 'react';
type Failure={id:string;message:string};
export function useFormValidation(language:string){
 const [errors,setErrors]=useState<Failure[]>([]);
 function validate(form:HTMLFormElement){
  form.querySelectorAll('[data-field-error]').forEach(node=>node.remove());
  const failures:Failure[]=[];
  const controls=Array.from(form.elements).filter((node):node is HTMLInputElement|HTMLSelectElement=>node instanceof HTMLInputElement||node instanceof HTMLSelectElement);
  for(const [index,input] of controls.entries()){
   input.removeAttribute('aria-invalid');
   input.setAttribute('aria-describedby',(input.getAttribute('aria-describedby')||'').split(' ').filter(x=>x&&!x.endsWith('-error')).join(' '));
   if(!input.willValidate||input.validity.valid)continue;
   input.id ||= 'required-field-'+index;
   const label=(input.labels?.[0]?.textContent||input.name||'').trim().replace(/\s+/g,' ');
    const message=label || (language==='ru'?'Обязательное поле':'Required field');
   failures.push({id:input.id,message});input.setAttribute('aria-invalid','true');
  }
  setErrors(failures);
  if(failures.length)requestAnimationFrame(()=>document.getElementById(failures[0].id)?.focus());
  return !failures.length;
 }
  const summary=errors.length?<p role="alert" className="source-error">{language==='ru'?'Проверь выделенные поля.':'Check the highlighted fields.'}</p>:null;
 function clear(){
  for(const error of errors)document.getElementById(error.id)?.removeAttribute('aria-invalid');
  if(errors.length)setErrors([]);
 }
 return {validate,summary,clear};
}
